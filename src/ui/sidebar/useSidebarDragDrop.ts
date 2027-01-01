import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { workspaceActions } from '../../domains/workspace/services/workspaceActions';
import { useStatusStore } from '../../state/slices/statusSlice';
import { t } from '../../shared/i18n';
import { resolveDropTarget } from './dragDropTargets';
import { getSidebarErrorMeta } from './sidebarErrorCatalog';
import type { DragHoverState, DragState, DropState } from './SidebarTreeItems';

interface UseSidebarDragDropOptions {
  sidebarRef: RefObject<HTMLDivElement | null>;
  toggleNode: (path: string) => void;
  showLevel2SidebarError: (
    error: unknown,
    source: string,
    reason: string,
    suggestion: string,
  ) => void;
}

export function useSidebarDragDrop({
  sidebarRef,
  toggleNode,
  showLevel2SidebarError,
}: UseSidebarDragDropOptions) {
  const [dragState, setDragState] = useState<DragState>({
    isDragging: false,
    dragPath: null,
    dragType: null,
    dragRootPath: null,
  });
  const [dropState, setDropState] = useState<DropState>({
    dropTargetPath: null,
    dropPosition: null,
  });
  const [dragHoverState, setDragHoverState] = useState<DragHoverState>({
    hoverTargetPath: null,
    hoverTargetType: null,
    reason: null,
  });

  const dragExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragStateRef = useRef(dragState);
  const dropStateRef = useRef(dropState);

  useEffect(() => {
    dragStateRef.current = dragState;
  }, [dragState]);

  useEffect(() => {
    dropStateRef.current = dropState;
  }, [dropState]);

  const findTreeNode = useCallback(
    (target: EventTarget | null): HTMLElement | null => {
      const el = target as HTMLElement | null;
      if (!el?.closest) return null;
      const node = el.closest('[data-tree-path]') as HTMLElement | null;
      if (node && sidebarRef.current?.contains(node)) return node;
      return null;
    },
    [sidebarRef],
  );

  const syncDropState = useCallback((next: DropState) => {
    dropStateRef.current = next;
    setDropState(next);
  }, []);

  const syncDragHoverState = useCallback((next: DragHoverState) => {
    setDragHoverState(next);
  }, []);

  const resolveDropStateFromNode = useCallback(
    (treeNode: HTMLElement | null, ds: DragState): DropState => {
      const resolved = resolveDropTarget(
        treeNode
          ? {
              treePath: treeNode.dataset.treePath ?? null,
              treeType:
                (treeNode.dataset.treeType as
                  | 'file'
                  | 'directory'
                  | undefined) ?? null,
              treeRoot: treeNode.dataset.treeRoot ?? null,
            }
          : null,
        ds,
      );

      return {
        dropTargetPath: resolved.dropTargetPath,
        dropPosition: resolved.dropPosition,
      };
    },
    [],
  );

  // Document-level drag event handlers (capture phase)
  // This bypasses React's event delegation which is unreliable in WebView2
  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      const ds = dragStateRef.current;
      if (!ds.isDragging || !ds.dragPath) return;

      const treeNode = findTreeNode(e.target);
      if (!treeNode) {
        if (sidebarRef.current?.contains(e.target as Node)) {
          e.preventDefault();
          e.dataTransfer!.dropEffect = 'move';
        }
        syncDragHoverState({
          hoverTargetPath: null,
          hoverTargetType: null,
          reason: null,
        });
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const resolvedHover = resolveDropTarget(
        {
          treePath: treeNode.dataset.treePath ?? null,
          treeType:
            (treeNode.dataset.treeType as 'file' | 'directory' | undefined) ??
            null,
          treeRoot: treeNode.dataset.treeRoot ?? null,
        },
        ds,
      );
      syncDragHoverState({
        hoverTargetPath: treeNode.dataset.treePath ?? null,
        hoverTargetType:
          (treeNode.dataset.treeType as 'file' | 'directory' | undefined) ??
          null,
        reason: resolvedHover.reason,
      });

      const nextDropState = resolveDropStateFromNode(treeNode, ds);
      if (!nextDropState.dropTargetPath || !nextDropState.dropPosition) {
        e.dataTransfer!.dropEffect = 'none';
        syncDropState({ dropTargetPath: null, dropPosition: null });
        return;
      }

      syncDropState(nextDropState);

      if (treeNode.dataset.treeType === 'directory') {
        const targetPath = nextDropState.dropTargetPath;

        if (dragExpandTimerRef.current === null) {
          dragExpandTimerRef.current = setTimeout(() => {
            toggleNode(targetPath);
            dragExpandTimerRef.current = null;
          }, 500);
        }
      } else {
        if (dragExpandTimerRef.current) {
          clearTimeout(dragExpandTimerRef.current);
          dragExpandTimerRef.current = null;
        }
      }

      e.dataTransfer!.dropEffect = 'move';
    };

    const onDrop = async (e: DragEvent) => {
      const ds = dragStateRef.current;
      if (!ds.isDragging || !ds.dragPath) return;

      if (!sidebarRef.current?.contains(e.target as Node)) return;

      e.preventDefault();
      e.stopPropagation();

      if (dragExpandTimerRef.current) {
        clearTimeout(dragExpandTimerRef.current);
        dragExpandTimerRef.current = null;
      }

      const sourcePath = ds.dragPath;
      const treeNode = findTreeNode(e.target);
      const liveDropState =
        dropStateRef.current.dropTargetPath && dropStateRef.current.dropPosition
          ? dropStateRef.current
          : resolveDropStateFromNode(treeNode, ds);

      setDragState({
        isDragging: false,
        dragPath: null,
        dragType: null,
        dragRootPath: null,
      });

      const resolvedTarget = liveDropState.dropTargetPath;
      const position = liveDropState.dropPosition;
      syncDropState({ dropTargetPath: null, dropPosition: null });
      syncDragHoverState({
        hoverTargetPath: null,
        hoverTargetType: null,
        reason: null,
      });

      if (!position || !resolvedTarget) {
        if (treeNode) {
          useStatusStore.getState().setStatus('error', t('move.invalidTarget'));
        }
        return;
      }

      const result = await workspaceActions.moveNode(
        sourcePath,
        resolvedTarget,
        position,
      );

      if (!result.ok) {
        console.warn('[drag] move failed', {
          sourcePath,
          resolvedTarget,
          position,
          result,
        });
        const moveError = getSidebarErrorMeta('move');
        showLevel2SidebarError(
          new Error(moveError.reason),
          moveError.source,
          moveError.reason,
          moveError.suggestion,
        );
      }
    };

    const onDragLeave = (e: DragEvent) => {
      if (!dragStateRef.current.isDragging) return;
      if (
        sidebarRef.current &&
        !sidebarRef.current.contains(e.relatedTarget as Node | null)
      ) {
        if (dragExpandTimerRef.current) {
          clearTimeout(dragExpandTimerRef.current);
          dragExpandTimerRef.current = null;
        }
        syncDropState({ dropTargetPath: null, dropPosition: null });
        syncDragHoverState({
          hoverTargetPath: null,
          hoverTargetType: null,
          reason: null,
        });
      }
    };

    document.addEventListener('dragover', onDragOver, true);
    document.addEventListener('drop', onDrop, true);
    document.addEventListener('dragleave', onDragLeave, true);
    return () => {
      document.removeEventListener('dragover', onDragOver, true);
      document.removeEventListener('drop', onDrop, true);
      document.removeEventListener('dragleave', onDragLeave, true);
    };
  }, [
    findTreeNode,
    resolveDropStateFromNode,
    showLevel2SidebarError,
    sidebarRef,
    syncDragHoverState,
    syncDropState,
    toggleNode,
  ]);

  const handleDragStart = useCallback(
    (
      e: React.DragEvent,
      path: string,
      type: 'file' | 'directory',
      rootPath: string,
    ) => {
      e.stopPropagation();

      const dragData = { path, type, rootPath };
      e.dataTransfer.setData('application/json', JSON.stringify(dragData));
      e.dataTransfer.effectAllowed = 'move';

      setDragState({
        isDragging: true,
        dragPath: path,
        dragType: type,
        dragRootPath: rootPath,
      });
    },
    [],
  );

  const handleDragEnd = useCallback(() => {
    if (dragExpandTimerRef.current) {
      clearTimeout(dragExpandTimerRef.current);
      dragExpandTimerRef.current = null;
    }

    setDragState({
      isDragging: false,
      dragPath: null,
      dragType: null,
      dragRootPath: null,
    });
    syncDropState({
      dropTargetPath: null,
      dropPosition: null,
    });
    syncDragHoverState({
      hoverTargetPath: null,
      hoverTargetType: null,
      reason: null,
    });
  }, [syncDragHoverState, syncDropState]);

  return {
    dragState,
    dropState,
    dragHoverState,
    handleDragStart,
    handleDragEnd,
  };
}
