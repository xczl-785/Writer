// src/domains/workspace/services/workspaceActions.ts
// V6 工作区事务协调器 - 带快照 - 回滚机制

import { FsSafety } from '../../file/services/FsSafety';
import { FsService } from '../../file/services/FsService';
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
  isPathMatch,
  normalizePath,
} from '../../../shared/utils/pathUtils';
import { t } from '../../../shared/i18n';
import type { WorkspaceLoadResult } from '../../../types/WorkspaceErrors';
import {
  confirmWorkspaceAction,
  registerWorkspaceConfirmDialogHandler,
  type WorkspaceConfirmDialogHandler,
  type WorkspaceConfirmDialogOptions,
} from './workspaceConfirmPort';
import { moveWorkspaceNode } from './workspaceNodeMove';
import {
  loadWorkspaceConfigFile,
  saveWorkspaceConfigFile,
} from './workspaceFilePersistence';

export {
  registerWorkspaceConfirmDialogHandler,
  type WorkspaceConfirmDialogHandler,
  type WorkspaceConfirmDialogOptions,
};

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

  moveNode: (
    sourcePath: string,
    targetPath: string,
    dropPosition: 'inside' | 'above' | 'below',
  ): Promise<Result> => moveWorkspaceNode(sourcePath, targetPath, dropPosition),

  // ========== 工作区文件操作 ==========

  saveWorkspaceFile: (savePath: string): Promise<Result> =>
    saveWorkspaceConfigFile(savePath),

  loadWorkspaceFile: (workspacePath: string): Promise<WorkspaceLoadResult> =>
    loadWorkspaceConfigFile(workspacePath, handleFileChange),
};
