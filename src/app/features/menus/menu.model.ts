import {
	type ContextMenuAction,
	type ContextMenuAt,
	type ContextMenuModes,
	type ContextMenuOptions,
	type ContextMenuRow,
	DropdownMenuItem,
	type DropdownMenuItemProps,
	DropdownMenuSwitch,
	type DropdownMenuSwitchProps,
	type IconName,
	showContextMenu,
} from '#libs/ui-core';
import { type ReactNode } from 'react';

/**
 * What stands at the start of an entry of a menu, so its labels line up and it is found
 * at a glance: an icon (from `MENU_ICONS`), or something drawn in its place. One of them is
 * required: an entry with none does not compile, a choice (`checked`) included, whose check
 * mark is at its other end.
 */
type Marked = { icon: IconName } | { leading: NonNullable<ReactNode> };

/** An action of a menu of the app. */
export type MenuAction = ContextMenuAction & Marked;

/** A row that opens a submenu: a family of actions under one name. */
export type MenuSubmenu = {
	items: MenuItem[];
	label: string;
	type: 'submenu';
	disabled?: boolean;
} & ({ icon: IconName } | { leading: NonNullable<ReactNode> });

/**
 * What a menu of the app holds: what the kit's context menu takes, with every action and
 * every submenu marked.
 */
export type MenuItem =
	| MenuAction
	| MenuSubmenu
	| (Omit<ContextMenuModes, 'modes'> & {
			modes: Array<{ id: string; items: MenuItem[]; label: string }>;
	  })
	| (Omit<ContextMenuRow, 'items'> & { items: MenuAction[] })
	| { items: MenuItem[]; label: string; type: 'group' }
	| { type: 'separator' };

/**
 * Opens a menu of the app at the pointer, or under an element: `showContextMenu` of the
 * kit, for entries that all carry their mark.
 *
 * @example
 * ```tsx
 * <li onContextMenu={(event) => showMenu(event, [
 *   { id: 'rename', icon: MENU_ICONS.rename, label: texts.rename, onSelect: rename },
 * ])} />
 * ```
 *
 * @param at - the event of the right click, or the element the menu hangs from
 * @param items - its actions, lines, groups and submenus
 * @param options - its name
 */
export const showMenu = (
	at: ContextMenuAt,
	items: readonly MenuItem[],
	options?: ContextMenuOptions,
) => showContextMenu(at, items, options);

export type MenuEntryProps = Omit<DropdownMenuItemProps, 'icon' | 'leading'> &
	({ icon: IconName } | { leading: NonNullable<ReactNode> });

/**
 * An item of a dropdown menu of the app: `DropdownMenuItem` of the kit, which does not
 * compile without an icon or something drawn in its place.
 */
export const MenuEntry: (props: MenuEntryProps) => ReactNode = DropdownMenuItem;

/** An item of a dropdown menu of the app that is on or off, with its icon. */
export const MenuSwitch: (
	props: DropdownMenuSwitchProps & { icon: IconName },
) => ReactNode = DropdownMenuSwitch;
