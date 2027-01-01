/**
 * Sidebar Component with File Tree and Context Menu
 * V6 适配版本 - 支持多根文件夹工作区
 */

import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useFileTreeStore } from '../../domains/file/state/fileStore';
import { useWorkspaceStore } from '../../domains/workspace/state/workspaceStore';
import { useStatusStore } from '../../state/slices/statusSlice';
import { fileActions } from '../../domains/file/services/fileActions';
import { workspaceActions } from '../../domains/workspace/services/workspaceActions';
import {
  addFolderPathToWorkspace,
  openWorkspaceAtPath,
  openWorkspace,
  openFile,
} from '../../domains/workspace/services/WorkspaceManager';
import { FsService } from '../../domains/file/services/FsService';
import { FsSafety } from '../../domains/file/services/FsSafety';
import { handleDropToEditor } from '../../domains/file/services/SingleFileDropHandler';
import {
  classifyDroppedPaths,
  extractDroppedPaths,
} from '../../domains/workspace/services/droppedPaths';
import {
  canCreateFromWorkspace,
  resolveCreateEntryExplorerCommand,
} from '../../domains/workspace/services/createEntryCommands';
import type { FileNode } from '../../state/types';
import { useCreateEntry } from './useCreateEntry';
import {
  ContextMenu,
  useContextMenu,
} from '../../shared/components/ContextMenu';
import { DragDropHint } from '../components/ErrorStates';
import { getFileTreeMenuItems } from '../../shared/components/ContextMenu/fileTreeMenu';
import { showDeleteConfirmDialog } from '../components/Dialog';
import { WorkspaceRootHeader } from './WorkspaceRootHeader';
import {
  flattenFileNodes,
  findNodeByPath,
  filterVisibleNodes,
  getDisplayName,
} from './pathing';
import { flattenMultipleRoots } from '../components/VirtualizedFileTree';
import { VirtualizedFileTree } from '../components/VirtualizedFileTree/VirtualizedFileTree';
import { normalizePath } from '../../shared/utils/pathUtils';
import { isLeavingDropZone } from '../../shared/utils/dragLeave';
import { dispatchExplorerCommand, EXPLORER_COMMANDS } from './explorerCommands';
import { matchExplorerShortcut } from './explorerKeybindings';
import { Search, File, FilePlus, FolderPlus, X } from 'lucide-react';
import { t } from '../../shared/i18n';
import { showLevel2Notification } from '../../services/error/level2Notification';
import { getSidebarErrorMeta } from './sidebarErrorCatalog';
import { FileTreeNode, GhostRow } from './SidebarTreeItems';
import { useSidebarDragDrop } from './useSidebarDragDrop';

type SidebarProps = {
  isExternalDragOver?: boolean;
  dragClassificationType?: 'files' | 'folders' | null;
};

export function Sidebar({
  isExternalDragOver = false,
  dragClassificationType = null,
}: SidebarProps) {
  const showLevel2SidebarError = useCallback(
    (error: unknown, source: string, reason: string, suggestion: string) => {
      showLevel2Notification({
        error,
        source,
        reason,
        suggestion,
        dedupeKey: source,
      });
    },
    [],
  );

  // V6 状态获取 - 使用 selector 模式
  const rootFolders = useFileTreeStore((state) => state.rootFolders);
  const selectedPath = useFileTreeStore((state) => state.selectedPath);
  const setSelectedPath = useFileTreeStore((state) => state.setSelectedPath);
  const setNodes = useFileTreeStore((state) => state.setNodes);
  const loadingPaths = useFileTreeStore((state) => state.loadingPaths);
  const expandedPaths = useFileTreeStore((state) => state.expandedPaths);
  const expandNode = useFileTreeStore((state) => state.expandNode);
  const toggleNode = useFileTreeStore((state) => state.toggleNode);

  const folders = useWorkspaceStore((state) => state.folders);
  const activeFile = useWorkspaceStore((state) => state.activeFile);

  const contextMenu = useContextMenu();

  // V6 兼容：计算单一工作区路径（用于单文件夹模式的兼容逻辑）
  const currentPath = folders.length > 0 ? folders[0].path : null;

  // V6: 将所有根文件夹的树合并为统一的可见节点列表（用于搜索等功能）
  const allVisibleNodes = useMemo(() => {
    const allNodes: FileNode[] = [];
    for (const rootFolder of rootFolders) {
      const filtered = filterVisibleNodes(rootFolder.tree);
      allNodes.push(...filtered);
    }
    return allNodes;
  }, [rootFolders]);

  // 虚拟滚动阈值
  const VIRTUAL_SCROLL_THRESHOLD = 100;

  // V6: 扁平化文件树用于虚拟滚动
  const flattenedNodes = useMemo(() => {
    return flattenMultipleRoots(rootFolders, expandedPaths);
  }, [rootFolders, expandedPaths]);

  // 判断是否使用虚拟滚动
  const shouldUseVirtualization =
    flattenedNodes.length > VIRTUAL_SCROLL_THRESHOLD;

  const isSamePath = useCallback((left: string, right: string): boolean => {
    return normalizePath(left) === normalizePath(right);
  }, []);

  // V6: 根据选中路径找到对应的根路径
  const getRootPathForPath = (path: string | null): string | null => {
    if (!path) return currentPath;
    const normalizedPath = normalizePath(path);
    for (const folder of rootFolders) {
      const normalizedWorkspacePath = normalizePath(folder.workspacePath);
      if (
        normalizedPath === normalizedWorkspacePath ||
        normalizedPath.startsWith(normalizedWorkspacePath + '/')
      ) {
        return folder.workspacePath;
      }
    }
    return currentPath;
  };

  const selectedNode = selectedPath
    ? findNodeByPath(allVisibleNodes, selectedPath)
    : null;

  const {
    ghostNode,
    startCreate,
    beginCreateWithGhost,
    getCreateGhostTarget,
    commitCreate,
    cancelCreate,
  } = useCreateEntry({
    getRootPathForPath,
    currentPath,
    selectedPath,
    selectedNodeType: selectedNode?.type ?? null,
    activeFile,
    expandNode,
    setNodes,
    setSelectedPath,
  });

  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameTrigger, setRenameTrigger] = useState(0);
  const [explorerFocus, setExplorerFocus] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchActiveIndex, setSearchActiveIndex] = useState(0);
  const [isDragOver, setIsDragOver] = useState(false);

  useEffect(() => {
    const clearExternalDragOver = () => setIsDragOver(false);
    window.addEventListener('dragend', clearExternalDragOver);
    window.addEventListener('drop', clearExternalDragOver);
    window.addEventListener('blur', clearExternalDragOver);
    return () => {
      window.removeEventListener('dragend', clearExternalDragOver);
      window.removeEventListener('drop', clearExternalDragOver);
      window.removeEventListener('blur', clearExternalDragOver);
    };
  }, []);
  const sidebarRef = useRef<HTMLDivElement>(null);
  const {
    dragState,
    dropState,
    dragHoverState,
    handleDragStart,
    handleDragEnd,
  } = useSidebarDragDrop({
    sidebarRef,
    toggleNode,
    showLevel2SidebarError,
  });

  useEffect(() => {
    if (ghostNode || renamingPath) {
      setSearchQuery('');
    }
  }, [ghostNode, renamingPath]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  // V6: 搜索逻辑适配多根
  const searchMatches = useMemo(() => {
    if (!normalizedQuery) {
      return [] as FileNode[];
    }

    const allFiles = flattenFileNodes(allVisibleNodes);
    return allFiles.filter((node) => {
      const name = node.name.toLowerCase();
      const fullPath = node.path.toLowerCase();

      // V6: 计算相对路径（相对于各自的根文件夹）
      let relativePath = fullPath;
      for (const folder of rootFolders) {
        const prefix = folder.workspacePath.endsWith('/')
          ? folder.workspacePath
          : `${folder.workspacePath}/`;
        if (fullPath.startsWith(prefix.toLowerCase())) {
          relativePath = fullPath.slice(prefix.length);
          break;
        }
      }

      return (
        name.includes(normalizedQuery) ||
        fullPath.includes(normalizedQuery) ||
        relativePath.includes(normalizedQuery)
      );
    });
  }, [normalizedQuery, allVisibleNodes, rootFolders]);

  const isSearchActive = Boolean(normalizedQuery);

  useEffect(() => {
    if (!isSearchActive) {
      setSearchActiveIndex(0);
      return;
    }

    setSearchActiveIndex((idx) => {
      if (searchMatches.length === 0) {
        return 0;
      }
      if (idx < 0) return 0;
      if (idx >= searchMatches.length) return searchMatches.length - 1;
      return idx;
    });
  }, [isSearchActive, searchMatches.length]);

  const openSearchMatch = (match: FileNode | undefined): void => {
    if (!match) {
      return;
    }
    setSelectedPath(match.path);
    void openFile(match.path);
  };

  const beginRenameSelection = () => {
    if (!selectedNode) {
      return;
    }
    setRenamingPath(selectedNode.path);
    setRenameTrigger((v) => v + 1);
  };

  const requestDeleteSelection = () => {
    if (!selectedNode) {
      return;
    }
    void confirmDeleteNode(selectedNode);
  };

  const copyPathToClipboard = async (path: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(path);
      useStatusStore.getState().setStatus('idle', t('sidebar.pathCopied'));
    } catch {
      const copyPathError = getSidebarErrorMeta('copyPath');
      showLevel2SidebarError(
        new Error(copyPathError.reason),
        copyPathError.source,
        copyPathError.reason,
        copyPathError.suggestion,
      );
    }
  };

  const revealInFileManager = async (path: string): Promise<void> => {
    try {
      await FsService.revealInFileManager(path);
    } catch {
      const revealError = getSidebarErrorMeta('reveal');
      showLevel2SidebarError(
        new Error(revealError.reason),
        revealError.source,
        revealError.reason,
        revealError.suggestion,
      );
    }
  };

  const confirmDeleteNode = async (node: FileNode): Promise<void> => {
    const displayName = getDisplayName(node);
    const confirmed = await showDeleteConfirmDialog(
      displayName,
      node.type === 'directory',
    );
    if (!confirmed) {
      return;
    }
    const success = await FsSafety.flushAffectedFiles(node.path);
    if (!success) {
      useStatusStore
        .getState()
        .setStatus('error', t('sidebar.saveBeforeDelete'));
      return;
    }

    try {
      await fileActions.deletePath(node.path);
    } catch (error) {
      const deleteError = getSidebarErrorMeta('delete');
      showLevel2SidebarError(
        error,
        deleteError.source,
        deleteError.reason,
        deleteError.suggestion,
      );
    }
  };

  const openNodeContextMenu = (
    event: React.MouseEvent,
    node: FileNode,
    rootPath: string,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    setSelectedPath(node.path);

    const isReservedPath = rootFolders.some(
      (f) => node.path === f.workspacePath,
    );
    const items = getFileTreeMenuItems({
      node,
      isReservedPath,
      onNewFile: () => {
        setSelectedPath(node.path);
        beginCreateWithGhost(
          getCreateGhostTarget('file', rootPath, node.path, node.type),
        );
      },
      onNewFolder: () => {
        setSelectedPath(node.path);
        beginCreateWithGhost(
          getCreateGhostTarget('directory', rootPath, node.path, node.type),
        );
      },
      onRename: () => {
        setSelectedPath(node.path);
        setRenamingPath(node.path);
        setRenameTrigger((v) => v + 1);
      },
      onRevealInFinder: () => {
        void revealInFileManager(node.path);
      },
      onCopyPath: () => {
        void copyPathToClipboard(node.path);
      },
      onDelete: () => {
        void confirmDeleteNode(node);
      },
    });

    contextMenu.open(event.clientX, event.clientY, items);
  };

  // 移动根文件夹（用于快捷键排序）
  const moveRootFolderUp = useCallback(() => {
    if (!selectedPath) return;
    // 检查选中的是否是根文件夹
    const isRootFolder = rootFolders.some(
      (f) => f.workspacePath === selectedPath,
    );
    if (!isRootFolder) return;

    workspaceActions.moveRootFolderUp(selectedPath);
  }, [selectedPath, rootFolders]);

  const moveRootFolderDown = useCallback(() => {
    if (!selectedPath) return;
    // 检查选中的是否是根文件夹
    const isRootFolder = rootFolders.some(
      (f) => f.workspacePath === selectedPath,
    );
    if (!isRootFolder) return;

    workspaceActions.moveRootFolderDown(selectedPath);
  }, [selectedPath, rootFolders]);

  const commandCtx = {
    hasWorkspace: canCreateFromWorkspace(currentPath),
    hasSelection: Boolean(selectedNode),
    openWorkspace,
    beginCreateFile: () => startCreate('file'),
    beginCreateFolder: () => startCreate('directory'),
    beginRenameSelection,
    requestDeleteSelection,
    showWorkspaceRequiredAlert: () =>
      useStatusStore
        .getState()
        .setStatus('error', t('sidebar.openWorkspaceFirst')),
    moveSelectionUp: moveRootFolderUp,
    moveSelectionDown: moveRootFolderDown,
  };

  useEffect(() => {
    const inputActive = ghostNode !== null || renamingPath !== null;

    const onKeyDown = (event: KeyboardEvent) => {
      if (!explorerFocus || inputActive || contextMenu.state.isOpen) {
        return;
      }

      const command = matchExplorerShortcut(event);
      if (!command) {
        return;
      }

      event.preventDefault();
      dispatchExplorerCommand(command, commandCtx);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- commandCtx is an object literal recreated every render; adding it would cause listener re-subscription on every render. Actual reactive deps are already listed.
  }, [
    explorerFocus,
    ghostNode,
    renamingPath,
    selectedNode,
    contextMenu.state.isOpen,
  ]);

  useEffect(() => {
    const onMenuCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string }>).detail;
      const command = resolveCreateEntryExplorerCommand(detail?.id ?? '');
      if (command) {
        dispatchExplorerCommand(command, commandCtx);
      }
    };

    window.addEventListener(
      'writer:sidebar-command',
      onMenuCommand as EventListener,
    );
    return () =>
      window.removeEventListener(
        'writer:sidebar-command',
        onMenuCommand as EventListener,
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- commandCtx is an object literal recreated every render
  }, [currentPath, selectedNode, ghostNode, renamingPath]);

  // V6: 渲染空状态 - 极简样式
  const renderEmptyState = () => (
    <div className="px-3 py-10 text-center text-[11px] text-zinc-300 italic">
      {rootFolders.length > 0 ? t('sidebar.noMarkdown') : t('sidebar.noFolder')}
    </div>
  );

  // V6: 渲染单个根文件夹的文件树
  const renderRootFolderTree = (
    rootFolder: {
      workspacePath: string;
      displayName: string;
      tree: FileNode[];
    },
    level: number = 0,
  ) => {
    const visibleNodes = filterVisibleNodes(rootFolder.tree);
    const isLoading = loadingPaths.has(rootFolder.workspacePath);
    const isExpanded = expandedPaths.has(rootFolder.workspacePath);
    const isSelected = Boolean(
      selectedPath && isSamePath(selectedPath, rootFolder.workspacePath),
    );

    return (
      <div key={rootFolder.workspacePath} className="root-folder-group">
        <WorkspaceRootHeader
          folder={rootFolder}
          isExpanded={isExpanded}
          isSelected={isSelected}
          onToggle={() => toggleNode(rootFolder.workspacePath)}
          onSelect={() => setSelectedPath(rootFolder.workspacePath)}
          onNewFile={() => {
            setSelectedPath(rootFolder.workspacePath);
            beginCreateWithGhost({
              parentPath: null,
              type: 'file',
              rootPath: rootFolder.workspacePath,
            });
          }}
          onNewFolder={() => {
            setSelectedPath(rootFolder.workspacePath);
            beginCreateWithGhost({
              parentPath: null,
              type: 'directory',
              rootPath: rootFolder.workspacePath,
            });
          }}
          isDropTarget={
            dropState.dropTargetPath === rootFolder.workspacePath &&
            dropState.dropPosition === 'inside'
          }
          rootDataAttrs={{
            'data-tree-path': rootFolder.workspacePath,
            'data-tree-type': 'directory',
            'data-tree-root': rootFolder.workspacePath,
          }}
        />

        {ghostNode &&
        normalizePath(ghostNode.rootPath) ===
          normalizePath(rootFolder.workspacePath) &&
        ghostNode.parentPath === null ? (
          <GhostRow
            level={level + 1}
            type={ghostNode.type}
            onCommit={commitCreate}
            onCancel={cancelCreate}
          />
        ) : null}

        {isLoading ? (
          <div className="px-3 py-2 text-xs text-zinc-400">
            {t('sidebar.loading')}
          </div>
        ) : isExpanded ? (
          visibleNodes.map((node) => (
            <FileTreeNode
              key={node.path}
              node={node}
              level={level + 1}
              selectedPath={selectedPath}
              activeFile={activeFile}
              renamingPath={renamingPath}
              renameTrigger={renameTrigger}
              ghostNode={ghostNode}
              onGhostCommit={commitCreate}
              onGhostCancel={cancelCreate}
              onOpenContextMenu={(e, n) =>
                openNodeContextMenu(e, n, rootFolder.workspacePath)
              }
              onShowLevel2Error={showLevel2SidebarError}
              onRequestRenameStart={(path) => setRenamingPath(path)}
              onRequestRenameEnd={() => setRenamingPath(null)}
              onSelect={(path) => setSelectedPath(path)}
              rootPath={rootFolder.workspacePath}
              dragState={dragState}
              dragHoverState={dragHoverState}
              dropState={dropState}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
            />
          ))
        ) : null}
      </div>
    );
  };

  return (
    <div
      ref={sidebarRef}
      className="h-full w-64 flex-shrink-0 select-none border-r border-zinc-200 bg-zinc-50 flex flex-col"
      role="region"
      aria-label={t('sidebar.title')}
      tabIndex={0}
      onFocusCapture={() => setExplorerFocus(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setExplorerFocus(false);
        }
      }}
      onDragEnter={(e) => {
        e.preventDefault();
        if (e.dataTransfer.types.includes('Files')) {
          setIsDragOver(true);
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = dragState.isDragging ? 'move' : 'copy';
      }}
      onDragLeave={(e) => {
        if (isLeavingDropZone(e.currentTarget, e.relatedTarget)) {
          setIsDragOver(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOver(false);
        const paths = extractDroppedPaths(
          e.dataTransfer.files as FileList & {
            [index: number]: File & { path?: string };
          },
        );

        void (async () => {
          const classification = await classifyDroppedPaths(
            paths,
            FsService.getPathKind,
          );

          if (classification.files.length > 0 && rootFolders.length === 0) {
            await handleDropToEditor(classification.files[0], {
              selectedPath: null,
              rootFolders: [],
              hasWorkspace: false,
              onOpenFile: workspaceActions.openFile,
              onRefreshFileTree: async () => {},
              onShowStatus: (type, message) => {
                const status =
                  type === 'error'
                    ? 'error'
                    : type === 'info'
                      ? 'loading'
                      : 'idle';
                useStatusStore.getState().setStatus(status, message);
              },
              showConflictDialog: async () => 'cancel',
              onSetDragOver: setIsDragOver,
              onSetDropBlocked: () => {},
              isSaving: () => false,
            });
            return;
          }

          if (classification.directories.length === 0) {
            useStatusStore
              .getState()
              .setStatus('error', t('workspace.dragFoldersOnly'));
            return;
          }

          if (rootFolders.length === 0) {
            const [firstPath, ...restPaths] = classification.directories;
            const opened = await openWorkspaceAtPath(firstPath);
            if (!opened) {
              return;
            }

            for (const path of restPaths) {
              const added = await addFolderPathToWorkspace(path);
              if (!added) {
                break;
              }
            }
            return;
          }

          for (const path of classification.directories) {
            const added = await addFolderPathToWorkspace(path);
            if (!added) {
              break;
            }
          }
        })();
      }}
    >
      {/* 侧边栏头部 - 规范 2.2.1: EXPLORER 标题 + 分隔线 */}
      <div
        className="sidebar-header h-10 px-3 flex items-center justify-between border-transparent"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        role="presentation"
      >
        <span className="sidebar-title text-[11px] font-bold text-zinc-400 uppercase tracking-widest">
          {rootFolders.length > 1 ? 'EXPLORER' : 'FILES'}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              dispatchExplorerCommand(EXPLORER_COMMANDS.NEW_FILE, commandCtx)
            }
            disabled={!canCreateFromWorkspace(currentPath)}
            className="p-2 rounded-md text-zinc-500 hover:text-zinc-800 hover:bg-zinc-200/50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-zinc-500 disabled:hover:bg-transparent"
            title={t('sidebar.newFile')}
          >
            <FilePlus size={16} />
          </button>
          <button
            type="button"
            onClick={() =>
              dispatchExplorerCommand(EXPLORER_COMMANDS.NEW_FOLDER, commandCtx)
            }
            disabled={!canCreateFromWorkspace(currentPath)}
            className="p-2 rounded-md text-zinc-500 hover:text-zinc-800 hover:bg-zinc-200/50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-zinc-500 disabled:hover:bg-transparent"
            title={t('sidebar.newFolder')}
          >
            <FolderPlus size={16} />
          </button>
        </div>
      </div>

      <div
        className="px-3 py-2 border-b border-zinc-200"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        role="presentation"
      >
        <label htmlFor="explorer-search" className="sr-only">
          {t('sidebar.search')}
        </label>
        <div className="relative">
          <Search
            size={14}
            className="absolute left-2 top-1/2 -translate-y-1/2 text-zinc-400"
            aria-hidden="true"
          />
          <input
            id="explorer-search"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (!isSearchActive) {
                return;
              }

              if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (searchMatches.length === 0) return;
                setSearchActiveIndex((v) => (v + 1) % searchMatches.length);
                return;
              }

              if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (searchMatches.length === 0) return;
                setSearchActiveIndex(
                  (v) => (v - 1 + searchMatches.length) % searchMatches.length,
                );
                return;
              }

              if (e.key === 'Enter') {
                if (searchMatches.length === 0) return;
                e.preventDefault();
                openSearchMatch(searchMatches[searchActiveIndex]);
              }
            }}
            disabled={rootFolders.length === 0}
            placeholder={
              rootFolders.length > 0
                ? t('sidebar.searchPlaceholder')
                : t('sidebar.openFolderToSearch')
            }
            className="w-full bg-white border border-zinc-200 rounded-md py-1.5 pl-8 pr-7 text-xs text-zinc-800 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all placeholder:text-zinc-400 disabled:opacity-60"
            aria-label={t('sidebar.search')}
            aria-controls={
              isSearchActive ? 'explorer-search-results' : undefined
            }
            aria-activedescendant={
              isSearchActive && searchMatches.length > 0
                ? `explorer-search-option-${searchActiveIndex}`
                : undefined
            }
            aria-autocomplete="list"
            autoComplete="off"
          />
          {searchQuery.trim().length > 0 && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded hover:bg-zinc-200 text-zinc-500 hover:text-zinc-700"
              aria-label="Clear search"
              title={t('sidebar.clear')}
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div
        className="flex-1 overflow-y-auto overflow-x-hidden py-2 relative"
        onClick={(e) => {
          if (e.currentTarget === e.target) {
            setSelectedPath(null);
          }
        }}
        onKeyDown={() => {}}
        role="presentation"
      >
        {/* 外部文件拖拽遮罩层 */}
        {(isDragOver || isExternalDragOver) && (
          <DragDropHint
            tone="sidebar"
            className="bg-zinc-50/85"
            label={
              rootFolders.length > 0
                ? t('fileDrop.addToWorkspace')
                : dragClassificationType === 'folders'
                  ? t('fileDrop.openWorkspace')
                  : t('fileDrop.openFile')
            }
          />
        )}

        {isSearchActive ? (
          <div>
            {searchMatches.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-32 text-zinc-400 text-sm">
                <Search size={24} className="mb-2 opacity-20" />
                <span>{t('sidebar.noMatches')}</span>
                <span className="mt-1 text-xs text-zinc-400">
                  {t('sidebar.tryDifferent')}
                </span>
              </div>
            ) : (
              <div
                id="explorer-search-results"
                role="listbox"
                aria-label="Search results"
                className="space-y-0.5"
              >
                {searchMatches.map((node, idx) => {
                  const isActive = idx === searchActiveIndex;
                  // V6: 找到对应的根路径计算相对路径
                  let relativePath = node.path;
                  for (const folder of rootFolders) {
                    const prefix = folder.workspacePath.endsWith('/')
                      ? folder.workspacePath
                      : `${folder.workspacePath}/`;
                    if (node.path.startsWith(prefix)) {
                      relativePath = node.path.slice(prefix.length);
                      break;
                    }
                  }
                  return (
                    <button
                      key={node.path}
                      id={`explorer-search-option-${idx}`}
                      role="option"
                      aria-selected={isActive}
                      type="button"
                      onMouseEnter={() => setSearchActiveIndex(idx)}
                      onClick={() => openSearchMatch(node)}
                      className={`w-full text-left group flex items-center gap-2 py-1.5 px-2 rounded-md cursor-pointer text-sm text-zinc-700 transition-colors duration-150 ease-in-out ${
                        isActive ? 'bg-blue-100/80' : 'hover:bg-zinc-200/60'
                      }`}
                      title={node.path}
                    >
                      <File size={16} className="text-zinc-500 flex-shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate leading-none">
                          {getDisplayName(node)}
                        </div>
                        <div className="truncate mt-0.5 text-[11px] text-zinc-400">
                          {relativePath}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : rootFolders.length === 0 && !ghostNode ? (
          renderEmptyState()
        ) : shouldUseVirtualization ? (
          // 虚拟滚动模式（节点数 > 100）
          <VirtualizedFileTree
            flattenedNodes={flattenedNodes}
            containerHeight={500}
            selectedPath={selectedPath}
            activeFile={activeFile}
            renamingPath={renamingPath}
            renameTrigger={renameTrigger}
            ghostNode={ghostNode}
            onToggleExpand={toggleNode}
            onSelect={setSelectedPath}
            onOpenContextMenu={openNodeContextMenu}
            onGhostCommit={commitCreate}
            onGhostCancel={cancelCreate}
            onRequestRenameStart={(path) => setRenamingPath(path)}
            onRequestRenameEnd={() => setRenamingPath(null)}
            onShowLevel2Error={showLevel2SidebarError}
            className="flex-1"
          />
        ) : (
          <div className="space-y-0.5">
            {/* V6: 渲染所有根文件夹 */}
            {rootFolders.map((rootFolder) =>
              renderRootFolderTree(rootFolder, 0),
            )}
          </div>
        )}
      </div>

      <ContextMenu
        isOpen={contextMenu.state.isOpen}
        x={contextMenu.state.x}
        y={contextMenu.state.y}
        items={contextMenu.state.items}
        onClose={contextMenu.close}
      />
    </div>
  );
}
