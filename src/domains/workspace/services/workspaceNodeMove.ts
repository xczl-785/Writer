import { FsSafety } from '../../file/services/FsSafety';
import { FsService } from '../../file/services/FsService';
import { useEditorStore } from '../../editor/state/editorStore';
import { useFileTreeStore } from '../../file/state/fileStore';
import { useWorkspaceStore } from '../state/workspaceStore';
import {
  getBasename,
  getParentPath,
  isPathMatch,
  joinPath,
  normalizePath,
} from '../../../shared/utils/pathUtils';
import { t } from '../../../shared/i18n';
import { showLevel2Toast } from '../../../services/notification/showLevel2Toast';
import { confirmWorkspaceAction } from './workspaceConfirmPort';

export type WorkspaceMoveResult = { ok: true } | { ok: false; error: string };

export async function moveWorkspaceNode(
  sourcePath: string,
  targetPath: string,
  dropPosition: 'inside' | 'above' | 'below',
): Promise<WorkspaceMoveResult> {
  try {
    const rootFolders = useFileTreeStore.getState().rootFolders;
    let sourceRootPath: string | null = null;
    let targetRootPath: string | null = null;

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

    if (isPathMatch(sourcePath, targetPath)) {
      return { ok: false, error: 'Cannot move to self or descendant' };
    }

    const sourceDrive = sourcePath.match(/^([a-zA-Z]:)/)?.[1]?.toUpperCase();
    const targetDrive = targetPath.match(/^([a-zA-Z]:)/)?.[1]?.toUpperCase();
    if (sourceDrive && targetDrive && sourceDrive !== targetDrive) {
      return { ok: false, error: t('move.crossDrive') };
    }

    const sourceName = getBasename(sourcePath);
    const newParentPath =
      dropPosition === 'inside'
        ? targetPath
        : getParentPath(targetPath) || targetRootPath;

    const newPath = joinPath(newParentPath, sourceName);

    const currentParentPath = getParentPath(sourcePath) || sourceRootPath;
    if (normalizePath(currentParentPath) === normalizePath(newParentPath)) {
      return { ok: true };
    }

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
        return { ok: true };
      }
      const tempPath = newPath + '.writer-move-backup';
      await FsService.renameNode(newPath, tempPath);
      try {
        await FsSafety.flushAffectedFiles(sourcePath);
        await FsService.renameNode(sourcePath, newPath);
        await FsService.deleteNode(tempPath);
      } catch (moveError) {
        try {
          await FsService.renameNode(tempPath, newPath);
        } catch {
          // Restore also failed — surface original error
        }
        throw moveError;
      }

      await FsSafety.flushAffectedFiles(newPath);
    } else {
      await FsSafety.flushAffectedFiles(sourcePath);
      await FsService.renameNode(sourcePath, newPath);
    }

    useWorkspaceStore.getState().renameFile(sourcePath, newPath);
    useEditorStore.getState().renameFile(sourcePath, newPath);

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

    fileTreeStore.expandNode(newParentPath);
    fileTreeStore.setSelectedPath(newPath);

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
}
