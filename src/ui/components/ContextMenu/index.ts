/**
 * Context Menu Module
 *
 * A complete context menu system following V5 UI/UX specification.
 */

export { ContextMenu } from './ContextMenu';
export type { ContextMenuProps } from './ContextMenu';

export { MenuItemComponent } from './MenuItem';
export type { MenuItemProps } from './MenuItem';

export { MenuDivider } from './MenuDivider';

export {
  contextMenuRegistry,
  isDivider,
  isMenuItem,
  divider,
} from './contextMenuRegistry';
export type {
  MenuItemConfig,
  MenuDividerConfig,
  MenuItem,
  ContextMenuConfig,
} from './contextMenuRegistry';

export { useContextMenu, createContextMenuHandler } from './useContextMenu';
export type { ContextMenuState, UseContextMenuResult } from './useContextMenu';
