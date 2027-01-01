/**
 * Dialog Module
 *
 * Reusable dialog components for V5.
 */

export { showConfirmDialog, showDeleteConfirmDialog } from './ConfirmDialog';
export type { ConfirmDialogOptions } from './ConfirmDialog';

export { showFileConflictDialog } from './FileConflictDialog';
export type { ConflictDialogAction } from './FileConflictDialog';

export { showWorkspaceLockDialog } from './WorkspaceLockDialog';
export type {
  WorkspaceLockDialogOptions,
  WorkspaceLockDialogResult,
} from './WorkspaceLockDialog';
