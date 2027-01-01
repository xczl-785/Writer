import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEditorStore } from '../../domains/editor/state/editorStore';
import { useStatusStore } from '../../state/slices/statusSlice';
import { useNotificationStore } from '../../state/slices/notificationSlice';
import { AutosaveService } from '../../domains/file/services/AutosaveService';
import { FsService } from '../../domains/file/services/FsService';
import { ErrorService } from '../../services/error/ErrorService';
import { t } from '../../shared/i18n';
import {
  filterSavableDirtyPaths,
  getCloseAction,
  getForceCloseHint,
} from '../closeWorkflow';

export function useAppWindowClose(
  currentPathRef: RefObject<string | undefined>,
) {
  const isClosingRef = useRef(false);
  const isProgrammaticCloseRef = useRef(false);
  const forceCloseRequestedRef = useRef(false);

  const showCloseFailureBanner = useCallback((error: unknown) => {
    useStatusStore.getState().setStatus('idle', null);
    ErrorService.handleWithInfo(error, 'window-close', {
      level: 'level3',
      source: 'window-close',
      reason: t('close.saveChangesFailed'),
      suggestion: getForceCloseHint(),
      dedupeKey: 'window-close:save-failed',
      actions: [
        {
          label: t('close.closeAnyway'),
          run: () => {
            forceCloseRequestedRef.current = true;
            void getCurrentWindow().close();
          },
        },
      ],
    });
  }, []);

  useEffect(() => {
    let unlistenFn: (() => void) | undefined;
    let isMounted = true;

    const setupListener = async () => {
      try {
        const appWindow = getCurrentWindow();
        const unlisten = await appWindow.onCloseRequested(async (event) => {
          if (isProgrammaticCloseRef.current) {
            return;
          }

          if (isClosingRef.current) {
            event.preventDefault();
            return;
          }

          const state = useEditorStore.getState();
          const dirtyPaths = Object.entries(state.fileStates)
            .filter(([, fileState]) => fileState.isDirty)
            .map(([path]) => path);
          const savableDirtyPaths = filterSavableDirtyPaths(
            dirtyPaths,
            currentPathRef.current ?? null,
          );
          const action = getCloseAction({
            hasDirty: savableDirtyPaths.length > 0,
            forceCloseRequested: forceCloseRequestedRef.current,
          });

          if (action === 'close_now') {
            forceCloseRequestedRef.current = false;
            return;
          }

          event.preventDefault();
          isClosingRef.current = true;

          try {
            for (const path of savableDirtyPaths) {
              if (AutosaveService.isPending(path)) {
                await AutosaveService.flush(path);
              }
            }

            const latestFileStates = useEditorStore.getState().fileStates;
            const remainingDirtyPaths = filterSavableDirtyPaths(
              Object.entries(latestFileStates)
                .filter(([, fileState]) => fileState.isDirty)
                .map(([path]) => path),
              currentPathRef.current ?? null,
            );
            for (const path of remainingDirtyPaths) {
              const fileState = latestFileStates[path];
              if (!fileState) continue;
              await FsService.writeFileAtomic(path, fileState.content);
              useEditorStore.getState().setDirty(path, false);
            }

            useNotificationStore.getState().dismissLevel3();
            isProgrammaticCloseRef.current = true;
            forceCloseRequestedRef.current = false;
            await appWindow.close();
          } catch (error) {
            showCloseFailureBanner(error);
            forceCloseRequestedRef.current = true;
            isProgrammaticCloseRef.current = false;
          } finally {
            isClosingRef.current = false;
          }
        });

        if (isMounted) {
          unlistenFn = unlisten;
        } else {
          unlisten();
        }
      } catch (error) {
        console.warn(
          'Failed to setup Tauri window listener (ignore if in browser):',
          error,
        );
      }
    };

    setupListener();

    return () => {
      isMounted = false;
      if (unlistenFn) {
        unlistenFn();
      }
    };
  }, [currentPathRef, showCloseFailureBanner]);
}
