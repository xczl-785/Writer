import { useCallback, useState } from 'react';
import { useStatusStore } from '../../state/slices/statusSlice';
import { useNotificationStore } from '../../state/slices/notificationSlice';
import {
  RecentItemsService,
  type RecentItem,
} from '../../domains/workspace/services/RecentItemsService';
import { workspaceActions } from '../../domains/workspace/services/workspaceActions';
import {
  addFolderToWorkspaceByDialog,
  openWorkspace,
  openWorkspaceFile,
} from '../../domains/workspace/services/WorkspaceManager';
import { t } from '../../shared/i18n';

function flattenRecentItems(
  data: Awaited<ReturnType<typeof RecentItemsService.getAll>>,
): RecentItem[] {
  return [...data.workspaces, ...data.folders, ...data.files];
}

export type ShowLevel2AppError = (
  error: unknown,
  source: string,
  reason: string,
  suggestion: string,
  dedupeKey?: string,
  onRetry?: () => void,
) => void;

export function useAppRecentItems(showLevel2AppError: ShowLevel2AppError) {
  const [recentItems, setRecentItems] = useState<RecentItem[]>([]);

  const refreshRecentItems = useCallback(async () => {
    const data = await RecentItemsService.getAll();
    setRecentItems(flattenRecentItems(data));
  }, []);

  const handleOpenFolder = useCallback(async () => {
    await openWorkspace();
    await refreshRecentItems();
  }, [refreshRecentItems]);

  const handleOpenWorkspaceFile = useCallback(async () => {
    await openWorkspaceFile();
    await refreshRecentItems();
  }, [refreshRecentItems]);

  const handleAddFolderToWorkspace = useCallback(async () => {
    await addFolderToWorkspaceByDialog();
    await refreshRecentItems();
  }, [refreshRecentItems]);

  const handleSelectWorkspace = useCallback(
    async function selectWorkspace(path: string): Promise<void> {
      try {
        useStatusStore.getState().setStatus('loading', t('workspace.loading'));
        const result = await workspaceActions.loadWorkspaceFile(path);
        if (result.ok) {
          useNotificationStore.getState().dismissLevel2();
          await RecentItemsService.addWorkspace(path);
          useStatusStore.getState().setStatus('idle');
        } else {
          showLevel2AppError(
            new Error(result.errorMessage),
            'app-recent-workspace',
            result.errorMessage,
            t('workspace.openWorkspaceRetrySuggestion'),
            `app-recent-workspace:${path}`,
            () => {
              void selectWorkspace(path);
            },
          );
        }
      } catch (error) {
        showLevel2AppError(
          error,
          'app-recent-workspace',
          t('workspace.openWorkspaceFailed'),
          t('workspace.openWorkspaceRetrySuggestion'),
          `app-recent-workspace:${path}`,
          () => {
            void selectWorkspace(path);
          },
        );
      }
    },
    [showLevel2AppError],
  );

  const handleSelectFolder = useCallback(
    async function selectFolder(path: string): Promise<void> {
      try {
        useStatusStore.getState().setStatus('loading', t('workspace.loading'));
        await workspaceActions.loadWorkspace(path);
        useNotificationStore.getState().dismissLevel2();
        await RecentItemsService.addFolder(path);
        useStatusStore.getState().setStatus('idle');
      } catch (error) {
        showLevel2AppError(
          error,
          'app-recent-folder',
          t('workspace.openFolderFailed'),
          t('workspace.openFolderRetrySuggestion'),
          `app-recent-folder:${path}`,
          () => {
            void selectFolder(path);
          },
        );
      }
    },
    [showLevel2AppError],
  );

  const handleSelectFile = useCallback(
    async function selectFile(path: string): Promise<void> {
      try {
        useStatusStore.getState().setStatus('loading', t('file.opening'));
        const result = await workspaceActions.openFile(path);
        if (result.ok) {
          useNotificationStore.getState().dismissLevel2();
          await RecentItemsService.addFile(path);
          useStatusStore.getState().setStatus('idle');
        } else {
          showLevel2AppError(
            new Error(result.reason),
            'app-recent-file',
            t('file.openFailed'),
            t('workspace.openRetrySuggestion'),
            `app-recent-file:${path}:${result.reason}`,
            () => {
              void selectFile(path);
            },
          );
        }
      } catch (error) {
        showLevel2AppError(
          error,
          'app-recent-file',
          t('file.openFailed'),
          t('workspace.openRetrySuggestion'),
          `app-recent-file:${path}`,
          () => {
            void selectFile(path);
          },
        );
      }
    },
    [showLevel2AppError],
  );

  const handleSelectRecentItem = useCallback(
    async (item: RecentItem) => {
      if (item.type === 'workspace') {
        await handleSelectWorkspace(item.path);
      } else if (item.type === 'folder') {
        await handleSelectFolder(item.path);
      } else {
        await handleSelectFile(item.path);
      }
      await refreshRecentItems();
    },
    [
      handleSelectFile,
      handleSelectFolder,
      handleSelectWorkspace,
      refreshRecentItems,
    ],
  );

  return {
    recentItems,
    refreshRecentItems,
    handleOpenFolder,
    handleOpenWorkspaceFile,
    handleAddFolderToWorkspace,
    handleSelectWorkspace,
    handleSelectFolder,
    handleSelectFile,
    handleSelectRecentItem,
  };
}
