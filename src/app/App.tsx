import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { UnlistenFn } from '@tauri-apps/api/event';
import { Editor } from '../domains/editor/core/Editor';
import { StateDebug } from '../ui/StateDebug';
import { Sidebar } from '../ui/sidebar/Sidebar';
import {
  getWorkspaceContext,
  useWorkspaceStore,
} from '../domains/workspace/state/workspaceStore';
import { useStatusStore } from '../state/slices/statusSlice';
import { useNotificationStore } from '../state/slices/notificationSlice';
import { useSettingsStore } from '../domains/settings/state/settingsStore';
import { useViewModeStore } from '../state/slices/viewModeSlice';
import { StatusBar } from '../ui/statusbar/StatusBar';
import { FsService } from '../domains/file/services/FsService';
import { extractDroppedPaths } from '../domains/workspace/services/droppedPaths';
import { scheduleTauriBridgeWarmup } from '../services/runtime/TauriWarmup';
import {
  getInitialFilePath,
  listenFileOpen,
} from '../services/startup/StartupService';
import { showLevel2Notification } from '../services/error/level2Notification';
import { createRetryAction } from '../services/error/retryActions';
import { useNativeMenuBridge } from './useNativeMenuBridge';
import { RecentWorkspacesMenu } from '../ui/components/RecentWorkspaces/RecentWorkspacesMenu';
import {
  DragDropHint,
  EditorDropBlockedOverlay,
} from '../ui/components/ErrorStates';
import { EmptyStateWorkspace } from '../ui/workspace/EmptyStateWorkspace';
import {
  RECENT_ITEMS_CHANGED_EVENT,
  RecentItemsService,
  type RecentItem,
} from '../domains/workspace/services/RecentItemsService';
import { workspaceActions } from '../domains/workspace/services/workspaceActions';
import {
  t,
  getLocale,
  getLocalePreference,
  setLocalePreference,
  type LocalePreference,
} from '../shared/i18n';
import {
  registerFileCommands,
  registerEditCommands,
  registerFormatCommands,
  registerParagraphCommands,
  registerViewCommands,
  registerHelpCommands,
} from './commands';
import { SettingsPanel } from '../ui/components/Settings';
import { AboutWriterPanel } from '../ui/components/About';
import { useViewportTier } from '../ui/layout/useViewportTier';
import { useFocusZenWakeup } from '../ui/layout/useFocusZenWakeup';
import { AppChrome } from './AppChrome';
import { NotificationHost } from '../ui/notifications/NotificationHost';
import { createAppChromeModel } from '../ui/chrome/chromeState';
import { getWorkspaceIndicatorLabel } from '../domains/workspace/services/workspaceIndicator';
import { useAppDragDrop } from './hooks/useAppDragDrop';
import { useAppWindowClose } from './hooks/useAppWindowClose';
import { useAppRecentItems } from './hooks/useAppRecentItems';
import { isLeavingDropZone } from '../shared/utils/dragLeave';
import './App.css';

const OPEN_RECENT_ITEM_EVENT = 'writer:open-recent-item';
const CLEAR_RECENT_ITEMS_EVENT = 'writer:clear-recent-items';

function App() {
  const { folders, activeFile, workspaceFile, isDirty } = useWorkspaceStore();
  const workspaceContext = getWorkspaceContext({
    folders,
    activeFile,
    openFiles: [],
    workspaceFile,
    isDirty,
  });
  const hasWorkspace = workspaceContext !== 'none';
  const hasOpenFile = activeFile !== null;
  const currentPath = folders[0]?.path;
  const workspaceName = getWorkspaceIndicatorLabel({
    folders,
    workspaceFile,
    isDirty,
  });
  const { tier } = useViewportTier();
  const isMinTier = tier === 'min';
  const typewriterEnabledByUser = useSettingsStore(
    (state) => state.typewriterEnabledByUser,
  );
  const setFocusZenEnabledByUser = useSettingsStore(
    (state) => state.setFocusZenEnabledByUser,
  );
  const enterZen = useViewModeStore((state) => state.enterZen);
  const exitZen = useViewModeStore((state) => state.exitZen);
  const isFocusZen = useViewModeStore((state) => state.isFocusZen);
  const setFocusZen = useViewModeStore((state) => state.setFocusZen);
  const isTypewriterActive = useViewModeStore(
    (state) => state.isTypewriterActive,
  );
  const syncTypewriterFromUserPreference = useViewModeStore(
    (state) => state.syncTypewriterFromUserPreference,
  );
  const focusZenEnabledByUser = useSettingsStore(
    (state) => state.focusZenEnabledByUser,
  );
  const [isSidebarVisible, setIsSidebarVisible] = useState(true);
  const isOverlaySidebar = isMinTier && isSidebarVisible;
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [isRecentMenuOpen, setIsRecentMenuOpen] = useState(false);
  const [localePreference, setLocalePreferenceState] =
    useState<LocalePreference>(() => getLocalePreference());
  const { isHeaderAwake, isFooterAwake } = useFocusZenWakeup({
    enabled: isFocusZen,
  });
  const previousIsMinTierRef = useRef<boolean | null>(null);
  const sidebarVisibilityRef = useRef<boolean>(isSidebarVisible);
  const sidebarVisibilityBeforeMinRef = useRef<boolean | null>(null);
  const currentPathRef = useRef(currentPath);
  const mainDropZoneRef = useRef<HTMLElement | null>(null);
  const sidebarDropZoneRef = useRef<HTMLDivElement | null>(null);
  const showStateDebug =
    import.meta.env.DEV && import.meta.env.VITE_SHOW_STATE_DEBUG === '1';

  useNativeMenuBridge(() => {
    useStatusStore.getState().setStatus('idle', t('status.menu.todo'));
  });

  const showLevel2AppError = useCallback(
    (
      error: unknown,
      source: string,
      reason: string,
      suggestion: string,
      dedupeKey = source,
      retryAction?: () => void,
    ) => {
      showLevel2Notification({
        error,
        source,
        reason,
        suggestion,
        dedupeKey,
        actions: retryAction ? [createRetryAction(retryAction)] : undefined,
      });
    },
    [],
  );

  const toggleSidebar = useCallback(() => {
    const nextVisible = !sidebarVisibilityRef.current;
    setIsSidebarVisible(nextVisible);
    if (nextVisible) {
      exitZen();
      return;
    }
    enterZen(typewriterEnabledByUser);
  }, [enterZen, exitZen, typewriterEnabledByUser]);
  const applyFocusZen = useCallback(
    (enabled: boolean) => {
      if (enabled) {
        if (!hasOpenFile) {
          useStatusStore
            .getState()
            .setStatus('error', t('status.menu.focusZenNoFile'));
          return;
        }
        setIsSidebarVisible(false);
        enterZen(typewriterEnabledByUser);
      }
      setFocusZen(enabled);
      setFocusZenEnabledByUser(enabled);
    },
    [
      enterZen,
      setFocusZen,
      setFocusZenEnabledByUser,
      typewriterEnabledByUser,
      hasOpenFile,
    ],
  );
  const {
    recentItems,
    refreshRecentItems,
    handleOpenFolder,
    handleOpenWorkspaceFile,
    handleAddFolderToWorkspace,
    handleSelectWorkspace,
    handleSelectFolder,
    handleSelectFile,
    handleSelectRecentItem,
  } = useAppRecentItems(showLevel2AppError);

  const {
    isEditorDragOver,
    setIsEditorDragOver,
    isEditorDropBlocked,
    isSidebarDragOver,
    dragClassificationType,
    handleDroppedFolders,
  } = useAppDragDrop({
    hasWorkspace,
    sidebarDropZoneRef,
    mainDropZoneRef,
    refreshRecentItems,
  });

  useAppWindowClose(currentPathRef);

  const chrome = createAppChromeModel({
    hasRecentItems: recentItems.length > 0,
    isSidebarVisible,
    isFocusZen,
    isHeaderAwake,
    onToggleSidebar: toggleSidebar,
    onSetSidebarVisible: setIsSidebarVisible,
    onSetFocusZen: applyFocusZen,
  });
  const openSettings = useCallback(() => setIsSettingsOpen(true), []);
  const closeSettings = useCallback(() => setIsSettingsOpen(false), []);
  const openAbout = useCallback(() => setIsAboutOpen(true), []);
  const closeAbout = useCallback(() => setIsAboutOpen(false), []);
  const openRecentMenu = useCallback(() => setIsRecentMenuOpen(true), []);
  const closeRecentMenu = useCallback(() => setIsRecentMenuOpen(false), []);

  const handleLocalePreferenceChange = useCallback(
    (preference: LocalePreference) => {
      setLocalePreference(preference);
      setLocalePreferenceState(getLocalePreference());
    },
    [],
  );

  useEffect(() => {
    void invoke('set_menu_locale', { locale: getLocale() }).catch(() => {
      // Ignore in web/test runtime where Tauri IPC may be unavailable.
    });
  }, [localePreference]);

  useEffect(() => {
    currentPathRef.current = currentPath;
  }, [currentPath]);

  useEffect(() => {
    sidebarVisibilityRef.current = isSidebarVisible;
  }, [isSidebarVisible]);

  useEffect(() => {
    syncTypewriterFromUserPreference(typewriterEnabledByUser);
  }, [syncTypewriterFromUserPreference, typewriterEnabledByUser]);

  useEffect(() => {
    setFocusZen(focusZenEnabledByUser);
  }, [focusZenEnabledByUser, setFocusZen]);

  useEffect(() => {
    void refreshRecentItems();
  }, [refreshRecentItems]);

  useEffect(() => {
    function handleRecentItemsChanged(): void {
      void refreshRecentItems();
    }

    function handleOpenRecentItem(event: Event): void {
      const detail = (event as CustomEvent<RecentItem>).detail;
      if (!detail) {
        return;
      }
      void handleSelectRecentItem(detail);
    }

    function handleClearRecentItems(): void {
      void RecentItemsService.clearAll();
    }

    window.addEventListener(
      RECENT_ITEMS_CHANGED_EVENT,
      handleRecentItemsChanged,
    );
    window.addEventListener(
      OPEN_RECENT_ITEM_EVENT,
      handleOpenRecentItem as EventListener,
    );
    window.addEventListener(CLEAR_RECENT_ITEMS_EVENT, handleClearRecentItems);

    return () => {
      window.removeEventListener(
        RECENT_ITEMS_CHANGED_EVENT,
        handleRecentItemsChanged,
      );
      window.removeEventListener(
        OPEN_RECENT_ITEM_EVENT,
        handleOpenRecentItem as EventListener,
      );
      window.removeEventListener(
        CLEAR_RECENT_ITEMS_EVENT,
        handleClearRecentItems,
      );
    };
  }, [handleSelectRecentItem, refreshRecentItems]);

  useEffect(() => {
    const previousIsMinTier = previousIsMinTierRef.current;
    if (previousIsMinTier === null) {
      previousIsMinTierRef.current = isMinTier;
      if (!isMinTier) {
        return;
      }
      sidebarVisibilityBeforeMinRef.current = sidebarVisibilityRef.current;
      setIsSidebarVisible(false);
      enterZen(typewriterEnabledByUser);
      return;
    }

    if (previousIsMinTier === isMinTier) {
      return;
    }
    previousIsMinTierRef.current = isMinTier;

    if (isMinTier) {
      sidebarVisibilityBeforeMinRef.current = sidebarVisibilityRef.current;
      setIsSidebarVisible(false);
      enterZen(typewriterEnabledByUser);
      return;
    }

    const sidebarVisibilityBeforeMin = sidebarVisibilityBeforeMinRef.current;
    sidebarVisibilityBeforeMinRef.current = null;
    if (sidebarVisibilityBeforeMin === null) return;

    setIsSidebarVisible(sidebarVisibilityBeforeMin);
    if (sidebarVisibilityBeforeMin) {
      exitZen();
      return;
    }
    enterZen(typewriterEnabledByUser);
  }, [enterZen, exitZen, isMinTier, typewriterEnabledByUser]);

  // Warm up Tauri IPC on idle time to reduce first native dialog latency.
  useEffect(() => {
    scheduleTauriBridgeWarmup();
  }, []);

  const openFileFromPath = useCallback(
    async function openPath(filePath: string): Promise<void> {
      const exists = await FsService.checkExists(filePath);
      if (!exists) {
        showLevel2AppError(
          new Error('File not found'),
          'startup-file-open',
          t('fileDrop.fileNotFound'),
          t('fileDrop.openFailed'),
          `startup-file-open:${filePath}:missing`,
          () => {
            void openPath(filePath);
          },
        );
        return;
      }

      const result = await workspaceActions.openFile(filePath);
      if (result.ok) {
        useNotificationStore.getState().dismissLevel2();
        useStatusStore.getState().setStatus('idle', t('fileDrop.openSuccess'));
      } else {
        showLevel2AppError(
          new Error(result.reason || t('fileDrop.openFailed')),
          'startup-file-open',
          t('fileDrop.openFailed'),
          t('workspace.openRetrySuggestion'),
          `startup-file-open:${filePath}:${result.reason ?? 'unknown'}`,
          () => {
            void openPath(filePath);
          },
        );
      }
    },
    [showLevel2AppError],
  );

  useEffect(() => {
    let unlisten: UnlistenFn | undefined;
    let mounted = true;

    const setup = async () => {
      try {
        const filePath = await getInitialFilePath();
        if (mounted && filePath) {
          await openFileFromPath(filePath);
        }

        unlisten = await listenFileOpen((path) => {
          if (mounted) {
            void openFileFromPath(path);
          }
        });
      } catch (error) {
        console.error('Failed to setup file open listener:', error);
      }
    };

    void setup();

    return () => {
      mounted = false;
      unlisten?.();
    };
  }, [openFileFromPath]);

  // Register menu commands
  useEffect(() => {
    const unregister = [
      registerFileCommands(
        setIsSidebarVisible,
        isSidebarVisible,
        openSettings,
        openRecentMenu,
      ),
      registerEditCommands(),
      registerFormatCommands(),
      registerParagraphCommands(),
      registerViewCommands(toggleSidebar),
      registerHelpCommands(openAbout),
    ];

    return () => {
      unregister.forEach((fn) => fn());
    };
  }, [
    isSidebarVisible,
    openSettings,
    toggleSidebar,
    openRecentMenu,
    openAbout,
  ]);

  // Handle window close requests (Tauri)
  return (
    <div
      className="app-container h-screen flex flex-col"
      data-viewport-tier={tier}
      data-overlay-mode={isOverlaySidebar}
    >
      <AppChrome chrome={chrome} />
      <div className="flex-grow flex overflow-hidden">
        {isOverlaySidebar ? (
          <>
            <div
              className="fixed inset-0 z-30 bg-black/10"
              onClick={() => chrome.actions.setSidebarVisible(false)}
            />
            <div
              ref={sidebarDropZoneRef}
              className="fixed inset-y-0 left-0 z-40"
            >
              <Sidebar
                isExternalDragOver={isSidebarDragOver}
                dragClassificationType={dragClassificationType}
              />
            </div>
          </>
        ) : isSidebarVisible ? (
          <div ref={sidebarDropZoneRef}>
            <Sidebar
              isExternalDragOver={isSidebarDragOver}
              dragClassificationType={dragClassificationType}
            />
          </div>
        ) : null}

        {/* Main Editor Area */}
        <main
          ref={mainDropZoneRef}
          className="flex-1 flex flex-col relative min-w-0 h-full"
        >
          <NotificationHost scope="editor" />
          {workspaceContext === 'none' && !hasOpenFile ? (
            <EmptyStateWorkspace
              onOpenFolder={handleOpenFolder}
              onOpenWorkspace={handleOpenWorkspaceFile}
              onDropItem={(paths) => {
                void handleDroppedFolders(paths, true);
              }}
              onSelectRecentItem={handleSelectRecentItem}
              recentItems={recentItems}
              isDragOver={isEditorDragOver}
              dragClassificationType={dragClassificationType}
              mode="welcome"
            />
          ) : workspaceContext === 'saved-empty' ? (
            <EmptyStateWorkspace
              onOpenFolder={handleOpenFolder}
              onOpenWorkspace={handleOpenWorkspaceFile}
              onPrimaryAction={() => {
                void handleAddFolderToWorkspace();
              }}
              onSecondaryAction={() => {
                void workspaceActions.closeWorkspace();
              }}
              onDropItem={(paths) => {
                void handleDroppedFolders(paths, false);
              }}
              isDragOver={isEditorDragOver}
              dragClassificationType={dragClassificationType}
              mode="saved-empty"
              workspaceName={workspaceName}
            />
          ) : (
            <div
              className={`flex-1 flex flex-col min-h-0 transition-colors ${
                isEditorDragOver ? 'bg-zinc-50' : ''
              }`}
              onDragEnter={(e) => {
                if (!e.dataTransfer.types.includes('Files')) {
                  return;
                }
                e.preventDefault();
                setIsEditorDragOver(true);
              }}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes('Files')) {
                  return;
                }
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                setIsEditorDragOver(true);
              }}
              onDragLeave={(e) => {
                if (isLeavingDropZone(e.currentTarget, e.relatedTarget)) {
                  setIsEditorDragOver(false);
                }
              }}
              onDrop={(e) => {
                if (!e.dataTransfer.types.includes('Files')) {
                  return;
                }
                e.preventDefault();
                setIsEditorDragOver(false);
                const paths = extractDroppedPaths(
                  e.dataTransfer.files as FileList & {
                    [index: number]: File & { path?: string };
                  },
                );
                void handleDroppedFolders(paths, e.metaKey || e.ctrlKey);
              }}
            >
              <EditorDropBlockedOverlay isVisible={isEditorDropBlocked} />
              {isEditorDragOver ? (
                <DragDropHint
                  label={
                    dragClassificationType === 'folders'
                      ? t('fileDrop.openWorkspace')
                      : t('fileDrop.openFile')
                  }
                />
              ) : null}
              <Editor
                isTypewriterActive={isTypewriterActive}
                viewportTier={tier}
                isFocusZen={isFocusZen}
                isHeaderAwake={isHeaderAwake}
                onSetFocusZen={chrome.actions.setFocusZen}
              />
            </div>
          )}
        </main>

        {/* Debug Sidebar (opt-in): set VITE_SHOW_STATE_DEBUG=1 */}
        {showStateDebug ? (
          <aside className="w-80 flex-shrink-0 overflow-auto bg-gray-100 p-4 h-full border-l">
            <StateDebug />
          </aside>
        ) : null}
      </div>
      <NotificationHost scope="global" />
      <StatusBar isFocusZen={isFocusZen} isVisibleInFocusZen={isFooterAwake} />
      <SettingsPanel
        isOpen={isSettingsOpen}
        viewportTier={tier}
        localePreference={localePreference}
        onLocalePreferenceChange={handleLocalePreferenceChange}
        onClose={closeSettings}
      />
      <AboutWriterPanel
        isOpen={isAboutOpen}
        viewportTier={tier}
        onClose={closeAbout}
      />
      <RecentWorkspacesMenu
        isOpen={isRecentMenuOpen}
        onSelectWorkspace={handleSelectWorkspace}
        onSelectFolder={handleSelectFolder}
        onSelectFile={handleSelectFile}
        onClose={closeRecentMenu}
      />
    </div>
  );
}

export default App;
