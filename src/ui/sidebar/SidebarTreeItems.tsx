import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, File } from 'lucide-react';
import type { FileNode } from '../../state/types';
import type { GhostNode } from './useCreateEntry';
import type { DropPosition } from './dragDropTargets';
import { InlineInput, type InlineCommitTrigger } from './InlineInput';
import { useStatusStore } from '../../state/slices/statusSlice';
import { fileActions } from '../../domains/file/services/fileActions';
import { openFile } from '../../domains/workspace/services/WorkspaceManager';
import { FsSafety } from '../../domains/file/services/FsSafety';
import {
  getDisplayName,
  getFileExtension,
  getParentPath,
  hasInvalidNodeName,
} from './pathing';
import { joinPath, normalizePath } from '../../shared/utils/pathUtils';
import { t } from '../../shared/i18n';
import { getSidebarErrorMeta } from './sidebarErrorCatalog';

export type DragState = {
  isDragging: boolean;
  dragPath: string | null;
  dragType: 'file' | 'directory' | null;
  dragRootPath: string | null;
};

export type DropState = {
  dropTargetPath: string | null;
  dropPosition: DropPosition | null;
};

export type DragHoverState = {
  hoverTargetPath: string | null;
  hoverTargetType: 'file' | 'directory' | null;
  reason:
    | 'directory'
    | 'file-parent-directory'
    | 'self-or-descendant'
    | 'missing-drag-path'
    | 'missing-candidate'
    | null;
};

export type FolderIconProps = {
  className?: string;
  filled?: boolean;
};

export function FolderIcon({ className, filled = false }: FolderIconProps) {
  if (filled) {
    return (
      <svg
        viewBox="0 0 24 24"
        className={className}
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M10 4H4.8A2.8 2.8 0 0 0 2 6.8v10.4A2.8 2.8 0 0 0 4.8 20h14.4A2.8 2.8 0 0 0 22 17.2V8.8A2.8 2.8 0 0 0 19.2 6H12z" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 7.8A2.8 2.8 0 0 1 5.8 5H10l2 2h6.2A2.8 2.8 0 0 1 21 9.8v8.4A2.8 2.8 0 0 1 18.2 21H5.8A2.8 2.8 0 0 1 3 18.2z" />
    </svg>
  );
}

export function GhostRow({
  level,
  type,
  onCommit,
  onCancel,
}: {
  level: number;
  type: 'file' | 'directory';
  onCommit: (name: string, trigger: InlineCommitTrigger) => Promise<void>;
  onCancel: () => void;
}) {
  return (
    <div
      className="flex items-center gap-1.5 py-1.5 px-2 rounded-md text-sm text-zinc-700"
      style={{ paddingLeft: `${level * 12 + 8}px` }}
    >
      <span className="w-4" aria-hidden="true" />
      <span className="text-zinc-400 flex-shrink-0">
        {type === 'directory' ? (
          <FolderIcon className="h-4 w-4 text-blue-500" />
        ) : (
          <File size={16} className="text-zinc-500" />
        )}
      </span>
      <InlineInput
        value=""
        placeholder={
          type === 'file'
            ? t('sidebar.untitled')
            : t('sidebar.newFolderPlaceholder')
        }
        onCommit={onCommit}
        onCancel={() => onCancel()}
        autoFocus={true}
      />
    </div>
  );
}

export function FileTreeNode({
  node,
  level,
  selectedPath,
  activeFile,
  renamingPath,
  renameTrigger,
  ghostNode,
  onGhostCommit,
  onGhostCancel,
  onOpenContextMenu,
  onShowLevel2Error,
  onRequestRenameStart,
  onRequestRenameEnd,
  onSelect,
  rootPath,
  dragState,
  dragHoverState,
  dropState,
  onDragStart,
  onDragEnd,
}: {
  node: FileNode;
  level: number;
  selectedPath: string | null;
  activeFile: string | null;
  renamingPath: string | null;
  renameTrigger: number;
  ghostNode: GhostNode | null;
  onGhostCommit: (name: string, trigger: InlineCommitTrigger) => Promise<void>;
  onGhostCancel: () => void;
  onOpenContextMenu: (event: React.MouseEvent, node: FileNode) => void;
  onShowLevel2Error: (
    error: unknown,
    source: string,
    reason: string,
    suggestion: string,
  ) => void;
  onRequestRenameStart: (path: string) => void;
  onRequestRenameEnd: () => void;
  onSelect: (path: string) => void;
  rootPath: string;
  dragState: DragState;
  dragHoverState: DragHoverState;
  dropState: DropState;
  onDragStart: (
    e: React.DragEvent,
    path: string,
    type: 'file' | 'directory',
    rootPath: string,
  ) => void;
  onDragEnd: () => void;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState(getDisplayName(node));
  const isDirectory = node.type === 'directory';
  const hasChildren = node.children && node.children.length > 0;
  const isFocused =
    selectedPath !== null &&
    normalizePath(selectedPath) === normalizePath(node.path);
  const isActiveFile =
    node.type === 'file' &&
    activeFile !== null &&
    normalizePath(activeFile) === normalizePath(node.path);
  const isActiveParent =
    isDirectory &&
    Boolean(activeFile) &&
    normalizePath(getParentPath(activeFile as string)) ===
      normalizePath(node.path);

  const isDraggingThis = dragState.dragPath === node.path;
  const isHoverTarget = dragHoverState.hoverTargetPath === node.path;
  const isFileDropProxyHover =
    isHoverTarget &&
    dragHoverState.hoverTargetType === 'file' &&
    dragHoverState.reason === 'file-parent-directory';
  const isDropTarget = dropState.dropTargetPath === node.path;
  const dropPosition = isDropTarget ? dropState.dropPosition : null;

  useEffect(() => {
    if (
      renamingPath !== null &&
      normalizePath(renamingPath) === normalizePath(node.path)
    ) {
      setRenameDraft(getDisplayName(node));
      setIsRenaming(true);
    }
  }, [node, renamingPath, renameTrigger]);

  useEffect(() => {
    if (
      isDirectory &&
      ghostNode !== null &&
      ghostNode.parentPath !== null &&
      normalizePath(ghostNode.parentPath) === normalizePath(node.path) &&
      !isExpanded
    ) {
      setIsExpanded(true);
    }
  }, [ghostNode, isDirectory, isExpanded, node.path]);

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    onSelect(node.path);

    if (isRenaming) {
      return;
    }

    if (isDirectory) {
      setIsExpanded(!isExpanded);
    } else {
      void openFile(node.path);
    }
  };

  const commitRename = async (
    nameRaw: string,
    trigger: InlineCommitTrigger,
  ): Promise<void> => {
    const oldName = getDisplayName(node);
    const newName = nameRaw.trim();

    if (!newName || newName === oldName) {
      setIsRenaming(false);
      onRequestRenameEnd();
      return;
    }

    if (hasInvalidNodeName(newName)) {
      if (trigger === 'enter') {
        useStatusStore.getState().setStatus('error', t('sidebar.invalidName'));
      }
      setRenameDraft(oldName);
      setIsRenaming(false);
      onRequestRenameEnd();
      return;
    }

    const success = await FsSafety.flushAffectedFiles(node.path);
    if (!success) {
      if (trigger === 'enter') {
        useStatusStore
          .getState()
          .setStatus('error', t('sidebar.saveBeforeRename'));
      }
      setRenameDraft(oldName);
      setIsRenaming(false);
      onRequestRenameEnd();
      return;
    }

    const parentPath = getParentPath(node.path);
    const newFileName =
      node.type === 'file'
        ? `${newName}${getFileExtension(node.name) || '.md'}`
        : newName;
    const newPath = parentPath
      ? joinPath(parentPath, newFileName)
      : newFileName;

    try {
      await fileActions.renamePath(node.path, newPath);

      onSelect(newPath);
    } catch (error) {
      const renameError = getSidebarErrorMeta('rename');
      onShowLevel2Error(
        error,
        renameError.source,
        renameError.reason,
        renameError.suggestion,
      );
      setRenameDraft(oldName);
    } finally {
      setIsRenaming(false);
      onRequestRenameEnd();
    }
  };

  const handleDragStart = (e: React.DragEvent) => {
    onDragStart(e, node.path, node.type, rootPath);
  };

  const getDragClasses = () => {
    const classes: string[] = [];

    if (isDraggingThis) {
      classes.push('opacity-50');
    }

    if (isDropTarget && dropPosition === 'inside') {
      classes.push('bg-blue-100 ring-2 ring-blue-400');
    }

    if (isFileDropProxyHover) {
      classes.push('bg-blue-50 ring-1 ring-blue-300');
    }

    return classes.join(' ');
  };

  return (
    <div>
      <div
        className={`group relative flex items-center gap-1.5 py-1.5 px-2 rounded-md cursor-pointer text-sm transition-colors duration-150 ease-in-out ${
          isDirectory
            ? isFocused
              ? 'bg-zinc-200 text-zinc-800'
              : 'text-zinc-500 hover:bg-zinc-200/40'
            : isActiveFile
              ? 'bg-blue-50/50 text-zinc-900'
              : isFocused
                ? 'bg-zinc-200 text-zinc-800'
                : 'text-zinc-700 hover:bg-zinc-200/50'
        } ${getDragClasses()}`}
        style={{ paddingLeft: `${level * 12 + 8}px` }}
        onClick={handleClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleClick(e as unknown as React.MouseEvent);
          }
        }}
        onContextMenu={(event) => onOpenContextMenu(event, node)}
        draggable={true}
        onDragStart={handleDragStart}
        onDragEnd={onDragEnd}
        data-tree-path={node.path}
        data-tree-type={node.type}
        data-tree-root={rootPath}
        role="button"
        tabIndex={0}
        aria-expanded={isDirectory ? isExpanded : undefined}
      >
        {isActiveFile ? (
          <span
            className="absolute left-0 top-1 bottom-1 w-[3px] rounded-r-full bg-blue-500"
            aria-hidden="true"
          />
        ) : null}
        {isDirectory ? (
          <span
            className={`transition-colors flex-shrink-0 ${
              isFocused
                ? 'text-zinc-800'
                : isActiveParent
                  ? 'text-zinc-500'
                  : 'text-zinc-300 group-hover:text-zinc-500'
            }`}
            aria-hidden="true"
          >
            {isExpanded ? (
              <ChevronDown size={14} />
            ) : (
              <ChevronRight size={14} />
            )}
          </span>
        ) : (
          <span className="w-3.5" aria-hidden="true" />
        )}
        <span
          className={`transition-colors flex-shrink-0 ${
            isDirectory
              ? isFocused
                ? 'text-zinc-800'
                : isActiveParent
                  ? 'text-zinc-500'
                  : 'text-zinc-300 group-hover:text-zinc-500'
              : isActiveFile
                ? 'text-blue-500'
                : isFocused
                  ? 'text-zinc-700'
                  : 'text-zinc-500'
          }`}
        >
          {isDirectory ? (
            <FolderIcon
              className="h-4 w-4"
              filled={isFocused || isActiveParent}
            />
          ) : (
            <File size={16} />
          )}
        </span>

        {isRenaming ? (
          <InlineInput
            value={renameDraft}
            onCommit={commitRename}
            onCancel={() => {
              setRenameDraft(getDisplayName(node));
              setIsRenaming(false);
              onRequestRenameEnd();
            }}
            autoFocus={true}
          />
        ) : (
          <span
            className={`truncate flex-1 leading-none py-0.5 ${
              isDirectory
                ? isFocused
                  ? 'font-semibold text-zinc-800'
                  : isActiveParent
                    ? 'font-medium text-zinc-500'
                    : 'text-zinc-500'
                : isActiveFile
                  ? isFocused
                    ? 'font-semibold text-zinc-900'
                    : 'font-medium text-zinc-900'
                  : isFocused
                    ? 'font-medium text-zinc-800'
                    : ''
            }`}
          >
            {getDisplayName(node)}
          </span>
        )}
      </div>

      {isDirectory && isExpanded && (
        <div>
          {ghostNode &&
            ghostNode.parentPath !== null &&
            normalizePath(ghostNode.parentPath) ===
              normalizePath(node.path) && (
              <GhostRow
                level={level + 1}
                type={ghostNode.type}
                onCommit={onGhostCommit}
                onCancel={onGhostCancel}
              />
            )}
          {hasChildren &&
            node.children!.map((child) => (
              <FileTreeNode
                key={child.path}
                node={child}
                level={level + 1}
                selectedPath={selectedPath}
                activeFile={activeFile}
                renamingPath={renamingPath}
                renameTrigger={renameTrigger}
                ghostNode={ghostNode}
                onGhostCommit={onGhostCommit}
                onGhostCancel={onGhostCancel}
                onOpenContextMenu={onOpenContextMenu}
                onShowLevel2Error={onShowLevel2Error}
                onRequestRenameStart={onRequestRenameStart}
                onRequestRenameEnd={onRequestRenameEnd}
                onSelect={onSelect}
                rootPath={rootPath}
                dragState={dragState}
                dragHoverState={dragHoverState}
                dropState={dropState}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
              />
            ))}
        </div>
      )}
    </div>
  );
}
