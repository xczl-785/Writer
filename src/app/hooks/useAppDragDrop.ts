import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useStatusStore } from '../../state/slices/statusSlice';
import { useFileTreeStore } from '../../domains/file/state/fileStore';
import { FsService } from '../../domains/file/services/FsService';
import { workspaceActions } from '../../domains/workspace/services/workspaceActions';
import { handleDroppedFolderPaths } from '../../domains/workspace/services/WorkspaceManager';
import {
  classifyDroppedPaths,
  extractDroppedPaths,
} from '../../domains/workspace/services/droppedPaths';
import {
  handleDropToEditor,
  handleDropToSidebar,
} from '../../domains/file/services/SingleFileDropHandler';
import type { DropHandlerDeps } from '../../domains/file/services/types';
import { showFileConflictDialog } from '../../ui/components/Dialog/FileConflictDialog.tsx';
import { t } from '../../shared/i18n';

type DropZone = { sidebar: boolean; main: boolean };

function isPointInsideElement(
  element: HTMLElement | null,
  x: number,
  y: number,
): boolean {
  if (!element) {
    return false;
  }

  const rect = element.getBoundingClientRect();
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

function getDropZone(
  sidebarRef: HTMLElement | null,
  mainRef: HTMLElement | null,
  x: number,
  y: number,
): DropZone {
  return {
    sidebar: isPointInsideElement(sidebarRef, x, y),
    main: isPointInsideElement(mainRef, x, y),
  };
}

function buildDropHandlerDeps(
  hasWorkspace: boolean,
  setEditorDragOver: (v: boolean) => void,
  setEditorDropBlocked: (v: boolean, reason?: string) => void,
): DropHandlerDeps {
  return {
    selectedPath: useFileTreeStore.getState().selectedPath,
    rootFolders: useFileTreeStore.getState().rootFolders,
    hasWorkspace,
    onOpenFile: workspaceActions.openFile,
    onRefreshFileTree: async (rootPath: string) => {
      const nodes = await FsService.listTree(rootPath);
      useFileTreeStore.getState().setNodes(rootPath, nodes);
    },
    onShowStatus: (type: 'success' | 'error' | 'info', message: string) => {
      const statusMap: Record<
        'success' | 'error' | 'info',
        'idle' | 'loading' | 'error'
      > = {
        success: 'idle',
        error: 'error',
        info: 'loading',
      };
      useStatusStore.getState().setStatus(statusMap[type], message);
    },
    showConflictDialog: async (fileName: string) =>
      showFileConflictDialog(fileName),
    onSetDragOver: setEditorDragOver,
    onSetDropBlocked: setEditorDropBlocked,
    isSaving: () => false,
  };
}

interface UseAppDragDropOptions {
  hasWorkspace: boolean;
  sidebarDropZoneRef: RefObject<HTMLDivElement | null>;
  mainDropZoneRef: RefObject<HTMLElement | null>;
  refreshRecentItems: () => Promise<void>;
}

export function useAppDragDrop({
  hasWorkspace,
  sidebarDropZoneRef,
  mainDropZoneRef,
  refreshRecentItems,
}: UseAppDragDropOptions) {
  const [isEditorDragOver, setIsEditorDragOver] = useState(false);
  const [isEditorDropBlocked, setIsEditorDropBlocked] = useState(false);
  const [isSidebarDragOver, setIsSidebarDragOver] = useState(false);
  const [dragClassificationType, setDragClassificationType] = useState<
    'files' | 'folders' | null
  >(null);
  const dragClassificationTypeRef = useRef<'files' | 'folders' | null>(null);

  const handleDroppedFolders = useCallback(
    async (paths: string[], openInNewWorkspace: boolean) => {
      const droppedPaths = extractDroppedPaths(paths.map((path) => ({ path })));
      const classification = await classifyDroppedPaths(
        droppedPaths,
        FsService.getPathKind,
      );

      if (classification.directories.length === 0) {
        useStatusStore
          .getState()
          .setStatus('error', t('workspace.dragFoldersOnly'));
        return;
      }

      await handleDroppedFolderPaths(classification.directories, {
        openInNewWorkspace,
      });
      await refreshRecentItems();
    },
    [refreshRecentItems],
  );

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let mounted = true;

    const clearDragState = () => {
      if (!mounted) return;
      dragClassificationTypeRef.current = null;
      setIsSidebarDragOver(false);
      setIsEditorDragOver(false);
      setIsEditorDropBlocked(false);
      setDragClassificationType(null);
    };

    const updateDragTargetForFiles = (zone: DropZone) => {
      dragClassificationTypeRef.current = 'files';
      setDragClassificationType('files');
      if (zone.sidebar) {
        setIsSidebarDragOver(true);
        setIsEditorDragOver(false);
        setIsEditorDropBlocked(false);
      } else if (zone.main) {
        setIsEditorDragOver(true);
        setIsEditorDropBlocked(false);
      } else {
        clearDragState();
      }
    };

    const updateDragTargetForFolders = (zone: DropZone) => {
      dragClassificationTypeRef.current = 'folders';
      setDragClassificationType('folders');
      setIsSidebarDragOver(zone.sidebar);
      setIsEditorDragOver(!hasWorkspace && !zone.sidebar && zone.main);
      setIsEditorDropBlocked(hasWorkspace && !zone.sidebar && zone.main);
    };

    const updateDragTarget = async (paths: string[], x: number, y: number) => {
      const classification = await classifyDroppedPaths(
        paths,
        FsService.getPathKind,
      );
      if (!mounted) {
        clearDragState();
        return;
      }

      const zone = getDropZone(
        sidebarDropZoneRef.current,
        mainDropZoneRef.current,
        x,
        y,
      );

      if (classification.files.length > 0) {
        updateDragTargetForFiles(zone);
        return;
      }

      if (classification.directories.length > 0) {
        updateDragTargetForFolders(zone);
        return;
      }

      clearDragState();
    };

    const handleDragOver = (x: number, y: number) => {
      if (!mounted) return;
      const zone = getDropZone(
        sidebarDropZoneRef.current,
        mainDropZoneRef.current,
        x,
        y,
      );

      const classification = dragClassificationTypeRef.current;
      if (classification === 'files') {
        updateDragTargetForFiles(zone);
      } else if (classification === 'folders') {
        updateDragTargetForFolders(zone);
      }
    };

    const handleFileDrop = async (filePath: string, zone: DropZone) => {
      const deps = buildDropHandlerDeps(
        hasWorkspace,
        setIsEditorDragOver,
        setIsEditorDropBlocked,
      );

      if (zone.sidebar && hasWorkspace) {
        await handleDropToSidebar(filePath, deps);
      } else {
        await handleDropToEditor(filePath, deps);
      }
      await refreshRecentItems();
    };

    const handleFolderDrop = async (directories: string[], zone: DropZone) => {
      if (!zone.sidebar && !zone.main) return;

      if (hasWorkspace && zone.main) {
        useStatusStore
          .getState()
          .setStatus('error', t('workspace.dropInEditorDisabled'));
        return;
      }

      await handleDroppedFolderPaths(directories, {
        openInNewWorkspace: !(hasWorkspace && zone.sidebar),
      });
      await refreshRecentItems();
    };

    const registerDragDrop = async () => {
      try {
        unlisten = await getCurrentWindow().onDragDropEvent(async (event) => {
          if (event.payload.type === 'leave') {
            clearDragState();
            return;
          }

          const scale = window.devicePixelRatio || 1;
          const x = event.payload.position.x / scale;
          const y = event.payload.position.y / scale;

          if (event.payload.type === 'enter') {
            await updateDragTarget(event.payload.paths, x, y);
            return;
          }

          if (event.payload.type === 'over') {
            handleDragOver(x, y);
            return;
          }

          const classification = await classifyDroppedPaths(
            event.payload.paths,
            FsService.getPathKind,
          );
          clearDragState();

          if (!mounted) return;

          const zone = getDropZone(
            sidebarDropZoneRef.current,
            mainDropZoneRef.current,
            x,
            y,
          );

          if (classification.files.length > 0) {
            await handleFileDrop(classification.files[0], zone);
            return;
          }

          if (classification.directories.length > 0) {
            await handleFolderDrop(classification.directories, zone);
            return;
          }

          useStatusStore
            .getState()
            .setStatus('error', t('workspace.dragFoldersOnly'));
        });
      } catch {
        // Ignore in non-Tauri runtimes.
      }
    };

    void registerDragDrop();

    const handleWindowReset = () => {
      clearDragState();
    };
    window.addEventListener('dragend', handleWindowReset);
    window.addEventListener('drop', handleWindowReset);
    window.addEventListener('blur', handleWindowReset);

    return () => {
      mounted = false;
      unlisten?.();
      window.removeEventListener('dragend', handleWindowReset);
      window.removeEventListener('drop', handleWindowReset);
      window.removeEventListener('blur', handleWindowReset);
    };
  }, [hasWorkspace, mainDropZoneRef, refreshRecentItems, sidebarDropZoneRef]);

  return {
    isEditorDragOver,
    setIsEditorDragOver,
    isEditorDropBlocked,
    isSidebarDragOver,
    dragClassificationType,
    handleDroppedFolders,
  };
}
