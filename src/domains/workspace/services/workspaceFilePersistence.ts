import {
  FsService,
  type FolderPathResult,
  type WorkspaceConfig,
} from '../../file/services/FsService';
import {
  useFileTreeStore,
  type RootFolderNode,
} from '../../file/state/fileStore';
import { useWorkspaceStore } from '../state/workspaceStore';
import {
  FileWatcherService,
  type FileChangeEvent,
} from '../../../services/filewatcher';
import {
  getBasename,
  getRelativePath,
  resolvePath,
} from '../../../shared/utils/pathUtils';
import {
  type WorkspaceLoadResult,
  createWorkspaceLoadError,
  inferErrorType,
} from '../../../types/WorkspaceErrors';

export type WorkspaceFileSaveResult =
  | { ok: true }
  | { ok: false; error: string };

export async function saveWorkspaceConfigFile(
  savePath: string,
): Promise<WorkspaceFileSaveResult> {
  const state = useWorkspaceStore.getState();

  try {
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
}

export async function loadWorkspaceConfigFile(
  workspacePath: string,
  onFileChange: (event: FileChangeEvent) => Promise<void>,
): Promise<WorkspaceLoadResult> {
  try {
    const exists = await FsService.checkExists(workspacePath);
    if (!exists) {
      return createWorkspaceLoadError(
        'file-not-found',
        `Workspace file not found: ${workspacePath}`,
        workspacePath,
      );
    }

    let config: WorkspaceConfig;
    try {
      config = await FsService.parseWorkspaceFile(workspacePath);
    } catch (parseError) {
      const errorMsg = String(parseError).toLowerCase();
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

    const absoluteFolderPaths = config.folders.map(
      (f: { path: string; name?: string }) => ({
        path: resolvePath(workspacePath, f.path),
        name: f.name,
      }),
    );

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
      throw batchError;
    }

    const failedFolders = batchResult.filter(
      (r: FolderPathResult) => r.error !== undefined,
    );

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

    const resolvedOpenFiles =
      config.state?.openFiles?.map((p: string) =>
        resolvePath(workspacePath, p),
      ) || [];
    const resolvedActiveFile = config.state?.activeFile
      ? resolvePath(workspacePath, config.state.activeFile)
      : null;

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

    await FileWatcherService.startWatching(allPaths, onFileChange);

    return { ok: true };
  } catch (error) {
    const errorMsg = String(error);
    const errorType = inferErrorType(errorMsg);
    return createWorkspaceLoadError(errorType, errorMsg, workspacePath);
  }
}
