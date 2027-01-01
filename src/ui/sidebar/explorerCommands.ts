import {
  EXPLORER_COMMANDS,
  type ExplorerCommandId,
} from '../../domains/workspace/services/createEntryCommands';

export { EXPLORER_COMMANDS, type ExplorerCommandId };

interface ExplorerCommandContext {
  hasWorkspace: boolean;
  hasSelection: boolean;
  openWorkspace: () => void;
  beginCreateFile: () => void;
  beginCreateFolder: () => void;
  beginRenameSelection: () => void;
  requestDeleteSelection: () => void;
  showWorkspaceRequiredAlert: () => void;
  moveSelectionUp?: () => void;
  moveSelectionDown?: () => void;
}

export const dispatchExplorerCommand = (
  command: ExplorerCommandId,
  ctx: ExplorerCommandContext,
): void => {
  switch (command) {
    case EXPLORER_COMMANDS.OPEN_WORKSPACE:
      ctx.openWorkspace();
      return;
    case EXPLORER_COMMANDS.NEW_FILE:
      if (!ctx.hasWorkspace) {
        ctx.showWorkspaceRequiredAlert();
        return;
      }
      ctx.beginCreateFile();
      return;
    case EXPLORER_COMMANDS.NEW_FOLDER:
      if (!ctx.hasWorkspace) {
        ctx.showWorkspaceRequiredAlert();
        return;
      }
      ctx.beginCreateFolder();
      return;
    case EXPLORER_COMMANDS.RENAME:
      if (!ctx.hasWorkspace || !ctx.hasSelection) {
        return;
      }
      ctx.beginRenameSelection();
      return;
    case EXPLORER_COMMANDS.DELETE:
      if (!ctx.hasWorkspace || !ctx.hasSelection) {
        return;
      }
      ctx.requestDeleteSelection();
      return;
    case EXPLORER_COMMANDS.MOVE_UP:
      if (!ctx.hasWorkspace || !ctx.hasSelection) {
        return;
      }
      ctx.moveSelectionUp?.();
      return;
    case EXPLORER_COMMANDS.MOVE_DOWN:
      if (!ctx.hasWorkspace || !ctx.hasSelection) {
        return;
      }
      ctx.moveSelectionDown?.();
      return;
    default:
      return;
  }
};
