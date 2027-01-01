// src/domains/workspace/services/workspaceActions.ts
// V6 工作区事务协调器 - 带快照 - 回滚机制

import { FsSafety } from '../../file/services/FsSafety';
import {
  FsService,
  type FolderPathResult,
  type WorkspaceConfig,
} from '../../file/services/FsService';
import { useEditorStore } from '../../editor/state/editorStore';
import {
  useFileTreeStore,
  type RootFolderNode,
} from '../../file/state/fileStore';
import {
  useWorkspaceStore,
  type WorkspaceFolder,
} from '../state/workspaceStore';
import { useStatusStore } from '../../../state/slices/statusSlice';
import { WorkspaceStatePersistence } from './WorkspaceStatePersistence';
import { FileWatcherService } from '../../../services/filewatcher';
import type { FileChangeEvent } from '../../../services/filewatcher';
import {
  getBasename,
  getParentPath,
  getRelativePath,
  isPathMatch,
  joinPath,
  normalizePath,
  resolvePath,
} from '../../../shared/utils/pathUtils';
import { t } from '../../../shared/i18n';
import {
  type WorkspaceLoadResult,
  createWorkspaceLoadError,
  inferErrorType,
} from '../../../types/WorkspaceErrors';
import { showLevel2Toast } from '../../../services/notification/showLevel2Toast';

interface WorkspaceSnapshot {
  folders: WorkspaceFolder[];
  rootFolders: RootFolderNode[];
}

export type OpenFileResult =
  | { ok: true }
  | { ok: false; reason: 'active-flush-failed' | 'target-flush-failed' };

export type Result = { ok: true } | { ok: false; error: string };

export type CloseWorkspaceResult =
  | { ok: true }
  | { ok: false; reason: 'cancelled' | 'save-failed' };

export interface WorkspaceConfirmDialogOptions {
  title: string;
  message: string;
  description?: string;
  okLabel?: string;
  cancelLabel?: string;
  kind?: 'warning' | 'error' | 'info';
}

export type WorkspaceConfirmDialogHandler = (
  options: WorkspaceConfirmDialogOptions,
) => Promise<boolean>;

let confirmDialogHandler: WorkspaceConfirmDialogHandler | null = null;

export function registerWorkspaceConfirmDialogHandler(
  handler: WorkspaceConfirmDialogHandler | null,
): void {
  confirmDialogHandler = handler;
}

async function confirmWorkspaceAction(
  options: WorkspaceConfirmDialogOptions,
): Promise<boolean> {
  if (confirmDialogHandler) {
    return confirmDialogHandler(options);
  }
  if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
    const fullMessage = options.description
      ? `${options.message}\n\n${options.description}`
      : options.message;
    return window.confirm(`${options.title}\n\n${fullMessage}`);
  }
  return false;
}

/**
 * 获取所有脏文件路径
 */
function getDirtyFiles(): string[] {
  const { fileStates } = useEditorStore.getState();
  return Object.entries(fileStates)
    .filter(([, state]) => state.isDirty)
    .map(([path]) => path);
}

/**
 * 保存所有脏文件
 */
async function saveAllDirtyFiles(dirtyFiles: string[]): Promise<boolean> {
  try {
    // 先刷新所有待保存的内容
    for (const path of dirtyFiles) {
      await FsSafety.flushAffectedFiles(path);
    }
    return true;
  } catch (error) {
    console.error('Failed to save dirty files:', error);
    return false;
  }
}

/**
 * 清空工作区状态
 */
function clearWorkspaceState(): void {
  useWorkspaceStore.setState({
    folders: [],
    workspaceFile: null,
    isDirty: false,
    openFiles: [],
    activeFile: null,
  });
  useEditorStore.setState({ fileStates: {} });
  useFileTreeStore.setState({
    rootFolders: [],
    expandedPaths: new Set(),
    selectedPath: null,
    loadingPaths: new Set(),
    errorPaths: new Map(),
    deletedPaths: new Set(),
  });
}

interface DetachWorkspaceFolderOptions {
  removeOpenDescendants: boolean;
  removeWorkspacePaths: boolean;
  removeEditorPaths: boolean;
  markDirty: boolean;
  persist: boolean;
}

async function detachWorkspaceFolder(
  folderPath: string,
  options: DetachWorkspaceFolderOptions,
): Promise<void> {
  if (options.removeOpenDescendants) {
    const filesToClose = useWorkspaceStore
      .getState()
      .openFiles.filter((path) => isPathMatch(folderPath, path));

    for (const file of filesToClose) {
      useWorkspaceStore.getState().closeFile(file);
    }
  }

  if (options.removeWorkspacePaths) {
    useWorkspaceStore.getState().removePath(folderPath);
  }

  if (options.removeEditorPaths) {
    useEditorStore.getState().removePath(folderPath);
  }

  useWorkspaceStore.getState().removeFolder(folderPath);
  useFileTreeStore.getState().removeRootFolder(folderPath);
  useFileTreeStore.setState((state) => {
    const nextExpandedPaths = new Set(state.expandedPaths);
    nextExpandedPaths.delete(folderPath);
    return { expandedPaths: nextExpandedPaths };
  });

  const selectedPath = useFileTreeStore.getState().selectedPath;
  if (selectedPath && isPathMatch(folderPath, selectedPath)) {
    useFileTreeStore.getState().setSelectedPath(null);
  }

  if (options.markDirty) {
    useWorkspaceStore.getState().setDirty(true);
  }

  if (options.persist) {
    await WorkspaceStatePersistence.saveCurrentState();
  }

  const remainingPaths = useWorkspaceStore
    .getState()
    .folders.map((f) => f.path);
  if (remainingPaths.length > 0) {
    await FileWatcherService.updateWatchPaths(remainingPaths);
  } else {
    await FileWatcherService.stopWatching();
  }
}

/**
 * 处理文件变化事件（来自 FileWatcherService）
 */
async function handleFileChange(event: FileChangeEvent): Promise<void> {
  const rootFolders = useFileTreeStore.getState().rootFolders;
  const normalizedEventPath = normalizePath(event.path);

  // 找到变化文件所属的根文件夹
  const affectedRoot = rootFolders.find((folder) =>
    isPathMatch(folder.workspacePath, normalizedEventPath),
  );

  if (!affectedRoot) return;

  const normalizedRootPath = normalizePath(affectedRoot.workspacePath);
  const isRootDeleted =
    normalizedEventPath === normalizedRootPath &&
    (event.type === 'unlink' || event.type === 'unlinkDir');

  if (isRootDeleted) {
    await detachWorkspaceFolder(affectedRoot.workspacePath, {
      removeOpenDescendants: false,
      removeWorkspacePaths: true,
      removeEditorPaths: true,
      markDirty: false,
      persist: false,
    });
    return;
  }

  // 刷新受影响的根文件夹树
  try {
    const refreshedNodes = await FsService.listTree(affectedRoot.workspacePath);
    useFileTreeStore
      .getState()
      .setNodes(affectedRoot.workspacePath, refreshedNodes);

    // 如果是删除事件，标记删除
    if (event.type === 'unlink' || event.type === 'unlinkDir') {
      useFileTreeStore.getState().markAsDeleted(event.path);
    }
  } catch (error) {
    console.error('Failed to refresh file tree:', error);
  }
}

export const workspaceActions = {
  // ========== 现有方法（兼容 V5）==========

  async openFile(path: string): Promise<OpenFileResult> {
    const { activeFile } = useWorkspaceStore.getState();

    if (activeFile) {
      const success = await FsSafety.flushAffectedFiles(activeFile);
      if (!success) return { ok: false, reason: 'active-flush-failed' };
    }

    if (path !== activeFile) {
      const success = await FsSafety.flushAffectedFiles(path);
      if (!success) return { ok: false, reason: 'target-flush-failed' };
    }

    const content = await FsService.readFile(path);
    useEditorStore.getState().initializeFile(path, content);
    useWorkspaceStore.getState().openFile(path);
    return { ok: true };
  },

  async loadWorkspace(path: string): Promise<number> {
    const nodes = await FsService.listTree(path);

    await FileWatcherService.startWatching([path], handleFileChange);

    // V5 兼容：单文件夹模式
    useWorkspaceStore.setState({
      folders: [{ path, index: 0 }],
      workspaceFile: null,
      isDirty: false,
      openFiles: [],
      activeFile: null,
    });
    useEditorStore.setState({ fileStates: {} });
    useFileTreeStore.getState().setRootFolders([
      {
        workspacePath: path,
        displayName: getBasename(path) || path,
        tree: nodes,
      },
    ]);
    useFileTreeStore.setState({
      expandedPaths: new Set([path]),
    });
    useFileTreeStore.getState().setSelectedPath(null);

    return nodes.length;
  },

  /**
   * 关闭工作区
   *
   * @param forceClose - 是否强制关闭（跳过未保存文件检查）
   * @returns 关闭结果
   */
  async closeWorkspace(forceClose = false): Promise<CloseWorkspaceResult> {
    const dirtyFiles = getDirtyFiles();

    // 如果有脏文件且非强制关闭，显示确认对话框
    if (dirtyFiles.length > 0 && !forceClose) {
      const message = t('workspace.closeDirtyMessage').replace(
        '{count}',
        String(dirtyFiles.length),
      );
      const description = t('workspace.closeDirtyDescription');

      const confirmed = await confirmWorkspaceAction({
        title: t('workspace.closeTitle'),
        message,
        description,
        okLabel: t('workspace.saveAndClose'),
        cancelLabel: t('workspace.closeWithoutSave'),
        kind: 'warning',
      });

      if (!confirmed) {
        // 用户选择不保存关闭 - 直接清空状态
        clearWorkspaceState();
        return { ok: true };
      }

      // 用户选择保存并关闭
      useStatusStore.getState().setStatus('saving', t('workspace.closing'));

      const saveSuccess = await saveAllDirtyFiles(dirtyFiles);
      if (!saveSuccess) {
        useStatusStore.getState().setStatus('error', t('status.saveFailed'));
        return { ok: false, reason: 'save-failed' };
      }
    }

    // 设置状态栏提示
    useStatusStore.getState().setStatus('loading', t('workspace.closing'));

    // 停止文件监听
    await FileWatcherService.stopWatching();

    // 清空状态
    clearWorkspaceState();

    // 重置状态栏
    useStatusStore.getState().setStatus('idle', null);

    return { ok: true };
  },

  /**
   * 强制关闭工作区（跳过未保存文件检查）
   * 保留同步版本以兼容旧代码
   */
  closeWorkspaceForce(): void {
    clearWorkspaceState();
  },

  // ========== 多文件夹支持（带快照回滚）==========

  addFolderToWorkspace: async (folderPath: string): Promise<Result> => {
    // 1. 检查是否已存在
    const currentFolders = useWorkspaceStore.getState().folders;
    if (currentFolders.some((f) => f.path === folderPath)) {
      return { ok: false, error: 'Folder already exists' };
    }

    // 2. 预先验证和加载文件树
    const treeResult = await FsService.listTree(folderPath);

    // 3. 快照当前状态（用于回滚）
    const snapshot: WorkspaceSnapshot = {
      folders: useWorkspaceStore.getState().folders,
      rootFolders: useFileTreeStore.getState().rootFolders,
    };

    try {
      // 4. 构建新数据
      const newFolder: WorkspaceFolder = {
        path: folderPath,
        index: currentFolders.length,
      };
      const newRoot: RootFolderNode = {
        workspacePath: folderPath,
        displayName: getBasename(folderPath) || folderPath,
        tree: treeResult,
      };

      // 5. 批量更新
      useWorkspaceStore.getState().addFolder(newFolder);
      useFileTreeStore.getState().addRootFolder(newRoot);
      useFileTreeStore.setState((state) => ({
        expandedPaths: new Set([...state.expandedPaths, folderPath]),
      }));

      // 6. 标记 isDirty
      useWorkspaceStore.getState().setDirty(true);

      // 7. 持久化状态
      await WorkspaceStatePersistence.saveCurrentState();

      // 8. 更新文件监听路径
      const allPaths = useWorkspaceStore.getState().folders.map((f) => f.path);
      await FileWatcherService.updateWatchPaths(allPaths);

      return { ok: true };
    } catch (error) {
      // 8. 回滚
      useWorkspaceStore.getState().restoreState({ folders: snapshot.folders });
      useFileTreeStore.getState().setRootFolders(snapshot.rootFolders);
      return { ok: false, error: String(error) };
    }
  },

  removeFolderFromWorkspace: async (folderPath: string): Promise<Result> => {
    // 1. 快照
    const snapshot: WorkspaceSnapshot = {
      folders: useWorkspaceStore.getState().folders,
      rootFolders: useFileTreeStore.getState().rootFolders,
    };

    try {
      await detachWorkspaceFolder(folderPath, {
        removeOpenDescendants: true,
        removeWorkspacePaths: false,
        removeEditorPaths: false,
        markDirty: true,
        persist: true,
      });

      return { ok: true };
    } catch (error) {
      // 5. 回滚
      useWorkspaceStore.getState().restoreState({ folders: snapshot.folders });
      useFileTreeStore.getState().setRootFolders(snapshot.rootFolders);
      return { ok: false, error: String(error) };
    }
  },

  reorderFolders: (fromIndex: number, toIndex: number): void => {
    useWorkspaceStore.getState().reorderFolders(fromIndex, toIndex);
    // 同步更新 filetreeStore 的顺序
    const folders = useWorkspaceStore.getState().folders;
    const rootFolders = useFileTreeStore.getState().rootFolders;
    const reorderedRootFolders = folders
      .map((f) => rootFolders.find((r) => r.workspacePath === f.path))
      .filter((r): r is RootFolderNode => r !== undefined);
    useFileTreeStore.getState().setRootFolders(reorderedRootFolders);
  },

  moveRootFolderUp: (folderPath: string): void => {
    useWorkspaceStore.getState().moveFolderUp(folderPath);
    useFileTreeStore.getState().moveRootFolderUp(folderPath);
    useWorkspaceStore.getState().setDirty(true);
  },

  moveRootFolderDown: (folderPath: string): void => {
    useWorkspaceStore.getState().moveFolderDown(folderPath);
    useFileTreeStore.getState().moveRootFolderDown(folderPath);
    useWorkspaceStore.getState().setDirty(true);
  },

  moveNode: async (
    sourcePath: string,
    targetPath: string,
    dropPosition: 'inside' | 'above' | 'below',
  ): Promise<Result> => {
    try {
      // 获取源节点信息
      const rootFolders = useFileTreeStore.getState().rootFolders;
      let sourceRootPath: string | null = null;
      let targetRootPath: string | null = null;

      // 找到源和目标所属的根文件夹
      for (const folder of rootFolders) {
        const wp = folder.workspacePath;
        if (isPathMatch(wp, sourcePath)) {
          sourceRootPath = wp;
        }
        if (isPathMatch(wp, targetPath)) {
          targetRootPath = wp;
        }
      }

      if (!sourceRootPath || !targetRootPath) {
        return { ok: false, error: 'Invalid source or target path' };
      }

      // 不允许移动到自身或子节点
      if (isPathMatch(sourcePath, targetPath)) {
        return { ok: false, error: 'Cannot move to self or descendant' };
      }

      // 跨驱动器检测（Windows）
      const sourceDrive = sourcePath.match(/^([a-zA-Z]:)/)?.[1]?.toUpperCase();
      const targetDrive = targetPath.match(/^([a-zA-Z]:)/)?.[1]?.toUpperCase();
      if (sourceDrive && targetDrive && sourceDrive !== targetDrive) {
        return { ok: false, error: t('move.crossDrive') };
      }

      // 计算新路径
      const sourceName = getBasename(sourcePath);
      const newParentPath =
        dropPosition === 'inside'
          ? targetPath
          : getParentPath(targetPath) || targetRootPath;

      const newPath = joinPath(newParentPath, sourceName);

      // 检查是否需要实际移动（同目录不需要移动）
      const currentParentPath = getParentPath(sourcePath) || sourceRootPath;
      if (normalizePath(currentParentPath) === normalizePath(newParentPath)) {
        return { ok: true };
      }

      // 同名冲突检测
      const exists = await FsService.checkExists(newPath);
      if (exists) {
        const targetDisplayName = getBasename(newParentPath);
        const confirmed = await confirmWorkspaceAction({
          title: t('confirm.moveConflictTitle'),
          message: t('confirm.moveConflict')
            .replace('{name}', sourceName)
            .replace('{target}', targetDisplayName),
          kind: 'warning',
          okLabel: t('confirm.replace'),
          cancelLabel: t('confirm.cancel'),
        });
        if (!confirmed) {
          return { ok: true }; // User cancelled, not an error
        }
        // Safe replace: rename target to temp, move source, then delete temp
        // If move fails, restore target from temp
        const tempPath = newPath + '.writer-move-backup';
        await FsService.renameNode(newPath, tempPath);
        try {
          await FsSafety.flushAffectedFiles(sourcePath);
          await FsService.renameNode(sourcePath, newPath);
          // Move succeeded, clean up backup
          await FsService.deleteNode(tempPath);
        } catch (moveError) {
          // Move failed, restore target from backup
          try {
            await FsService.renameNode(tempPath, newPath);
          } catch {
            // Restore also failed — surface original error
          }
          throw moveError;
        }

        // Also flush affected files in the replaced target
        await FsSafety.flushAffectedFiles(newPath);
      } else {
        // 刷新相关的脏文件
        await FsSafety.flushAffectedFiles(sourcePath);

        // 执行文件系统移动
        await FsService.renameNode(sourcePath, newPath);
      }

      // 更新状态
      useWorkspaceStore.getState().renameFile(sourcePath, newPath);
      useEditorStore.getState().renameFile(sourcePath, newPath);

      // 刷新源和目标根文件夹的树
      const fileTreeStore = useFileTreeStore.getState();
      if (sourceRootPath === targetRootPath) {
        const nodes = await FsService.listTree(sourceRootPath);
        fileTreeStore.setNodes(sourceRootPath, nodes);
      } else {
        const sourceNodes = await FsService.listTree(sourceRootPath);
        const targetNodes = await FsService.listTree(targetRootPath);
        fileTreeStore.setNodes(sourceRootPath, sourceNodes);
        fileTreeStore.setNodes(targetRootPath, targetNodes);
      }

      // 自动展开目标文件夹并选中移动后的节点
      fileTreeStore.expandNode(newParentPath);
      fileTreeStore.setSelectedPath(newPath);

      // Show success toast via level2 with success tone
      const targetDisplayName = getBasename(newParentPath);
      showLevel2Toast({
        tone: 'success',
        source: 'workspace-move',
        reason: t('move.success')
          .replace('{name}', sourceName)
          .replace('{target}', targetDisplayName),
        dedupeKey: `workspace-move:${newPath}`,
      });

      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  },

  // ========== 工作区文件操作 ==========

  saveWorkspaceFile: async (savePath: string): Promise<Result> => {
    const state = useWorkspaceStore.getState();

    try {
      // 将文件夹路径转换为相对于工作区文件的相对路径
      const foldersWithRelativePaths = state.folders.map((f) => ({
        path: getRelativePath(savePath, f.path),
        name: f.name,
      }));

      const config: WorkspaceConfig = {
        version: 1,
        folders: foldersWithRelativePaths,
        state: {
          openFiles: state.openFiles,
          activeFile: state.activeFile ?? undefined,
          sidebarVisible: true,
        },
      };

      await FsService.saveWorkspaceFile(savePath, config);
      useWorkspaceStore.getState().setWorkspaceFile(savePath);
      useWorkspaceStore.getState().setDirty(false);

      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  },

  loadWorkspaceFile: async (
    workspacePath: string,
  ): Promise<WorkspaceLoadResult> => {
    try {
      // 先检查工作区文件是否存在
      const exists = await FsService.checkExists(workspacePath);
      if (!exists) {
        return createWorkspaceLoadError(
          'file-not-found',
          `Workspace file not found: ${workspacePath}`,
          workspacePath,
        );
      }

      // 解析工作区文件
      let config: WorkspaceConfig;
      try {
        config = await FsService.parseWorkspaceFile(workspacePath);
      } catch (parseError) {
        const errorMsg = String(parseError).toLowerCase();
        // 区分权限错误和解析错误
        if (
          errorMsg.includes('permission') ||
          errorMsg.includes('access') ||
          errorMsg.includes('denied')
        ) {
          return createWorkspaceLoadError(
            'permission-denied',
            `Permission denied: ${workspacePath}`,
            workspacePath,
          );
        }
        return createWorkspaceLoadError(
          'parse-failed',
          `Failed to parse workspace file: ${parseError}`,
          workspacePath,
        );
      }

      // 将相对路径解析为绝对路径
      const absoluteFolderPaths = config.folders.map(
        (f: { path: string; name?: string }) => ({
          path: resolvePath(workspacePath, f.path),
          name: f.name,
        }),
      );

      // 批量加载所有文件夹树
      const paths = absoluteFolderPaths.map((f) => f.path);
      let batchResult: FolderPathResult[];
      try {
        batchResult = await FsService.listTreeBatch(paths);
      } catch (batchError) {
        const errorMsg = String(batchError).toLowerCase();
        if (
          errorMsg.includes('permission') ||
          errorMsg.includes('access') ||
          errorMsg.includes('denied')
        ) {
          return createWorkspaceLoadError(
            'permission-denied',
            `Permission denied to access workspace folders`,
            workspacePath,
          );
        }
        throw batchError; // 重新抛出其他错误
      }

      // 检查是否有文件夹加载失败
      const failedFolders = batchResult.filter(
        (r: FolderPathResult) => r.error !== undefined,
      );

      // 如果有文件夹加载失败，返回第一个错误
      if (failedFolders.length > 0) {
        const firstError = failedFolders[0];
        const errorMsg = firstError.error?.toLowerCase() || '';

        if (
          errorMsg.includes('permission') ||
          errorMsg.includes('access') ||
          errorMsg.includes('denied')
        ) {
          return createWorkspaceLoadError(
            'permission-denied',
            `Permission denied: ${firstError.path}`,
            firstError.path,
          );
        }

        if (
          errorMsg.includes('not found') ||
          errorMsg.includes('does not exist')
        ) {
          return createWorkspaceLoadError(
            'folder-not-found',
            `Folder not found: ${firstError.path}`,
            firstError.path,
          );
        }
      }

      const batchResultByPath = new Map(
        batchResult.map((result: FolderPathResult) => [result.path, result]),
      );
      const failedFolderLoads: Array<{ path: string; error: string }> = [];
      const rootFolders: RootFolderNode[] = [];

      for (const folder of absoluteFolderPaths) {
        const batchEntry = batchResultByPath.get(folder.path);

        if (batchEntry && batchEntry.error === undefined) {
          rootFolders.push({
            workspacePath: folder.path,
            displayName: folder.name || getBasename(folder.path) || folder.path,
            tree: batchEntry.nodes,
          });
          continue;
        }

        try {
          const fallbackNodes = await FsService.listTree(folder.path);
          rootFolders.push({
            workspacePath: folder.path,
            displayName: folder.name || getBasename(folder.path) || folder.path,
            tree: fallbackNodes,
          });
        } catch (fallbackError) {
          failedFolderLoads.push({
            path: folder.path,
            error: String(batchEntry?.error ?? fallbackError),
          });
        }
      }

      if (rootFolders.length === 0 && failedFolderLoads.length > 0) {
        const firstError = failedFolderLoads[0];
        const errorMsg = firstError.error.toLowerCase();

        if (
          errorMsg.includes('permission') ||
          errorMsg.includes('access') ||
          errorMsg.includes('denied')
        ) {
          return createWorkspaceLoadError(
            'permission-denied',
            `Permission denied: ${firstError.path}`,
            firstError.path,
          );
        }

        if (
          errorMsg.includes('not found') ||
          errorMsg.includes('does not exist')
        ) {
          return createWorkspaceLoadError(
            'folder-not-found',
            `Folder not found: ${firstError.path}`,
            firstError.path,
          );
        }

        return createWorkspaceLoadError(
          'unknown',
          firstError.error,
          firstError.path,
        );
      }

      // 解析 openFiles 和 activeFile 的相对路径
      const resolvedOpenFiles =
        config.state?.openFiles?.map((p: string) =>
          resolvePath(workspacePath, p),
        ) || [];
      const resolvedActiveFile = config.state?.activeFile
        ? resolvePath(workspacePath, config.state.activeFile)
        : null;

      // 原子更新所有 store
      useWorkspaceStore.getState().restoreState({
        folders: absoluteFolderPaths.map(
          (f: { path: string; name?: string }, i: number) => ({
            path: f.path,
            name: f.name,
            index: i,
          }),
        ),
        workspaceFile: workspacePath,
        isDirty: false,
        openFiles: resolvedOpenFiles,
        activeFile: resolvedActiveFile,
      });

      const allPaths = absoluteFolderPaths.map((f: { path: string }) => f.path);
      useFileTreeStore.getState().setRootFolders(rootFolders);
      useFileTreeStore.setState({
        expandedPaths: new Set(allPaths),
        errorPaths: new Map(
          failedFolderLoads.map((item) => [item.path, item.error]),
        ),
      });

      // 启动文件监听
      await FileWatcherService.startWatching(allPaths, handleFileChange);

      return { ok: true };
    } catch (error) {
      // 对于未知错误，推断错误类型
      const errorMsg = String(error);
      const errorType = inferErrorType(errorMsg);
      return createWorkspaceLoadError(errorType, errorMsg, workspacePath);
    }
  },
};
