export interface WorkspaceConfirmDialogOptions {
  title: string;
  message: string;
  description?: string;
  okLabel?: string;
  cancelLabel?: string;
  kind?: 'warning' | 'error' | 'info';
}

export type WorkspaceConfirmDialogHandler = (
  options: WorkspaceConfirmDialogOptions,
) => Promise<boolean>;

let confirmDialogHandler: WorkspaceConfirmDialogHandler | null = null;

export function registerWorkspaceConfirmDialogHandler(
  handler: WorkspaceConfirmDialogHandler | null,
): void {
  confirmDialogHandler = handler;
}

export async function confirmWorkspaceAction(
  options: WorkspaceConfirmDialogOptions,
): Promise<boolean> {
  if (confirmDialogHandler) {
    return confirmDialogHandler(options);
  }
  if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
    const fullMessage = options.description
      ? `${options.message}\n\n${options.description}`
      : options.message;
    return window.confirm(`${options.title}\n\n${fullMessage}`);
  }
  return false;
}
