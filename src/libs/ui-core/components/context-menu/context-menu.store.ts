import { type ReactNode } from 'react';
import { type IconName } from '../../icon/icon.registry.ts';
import { type MenuTone } from '../../internal/menu/icon-tones.ts';
import { type PopupAnchor } from '../../internal/popup/Popup.tsx';

/** An action of a context menu. */
export interface ContextMenuAction {
	id: string;
	label: string;
	/** How many things wait in it, at its end: a number, or a mark with one. */
	badge?: ReactNode;
	/** A check mark at its start: it is a choice that is on (`false`: one that is off). */
	checked?: boolean;
	disabled?: boolean;
	/** With `checked`: a switch at its end tells it, in place of the check mark. */
	isSwitch?: boolean;
	/** Its shortcut, at its end. */
	hint?: string;
	icon?: IconName;
	/** The kind of action it is, when its icon does not tell it; `null` is none. */
	iconTone?: MenuTone | null;
	/** Drawn in place of the icon: a swatch of color, a small picture. */
	leading?: ReactNode;
	/** `danger`: an action that ends or removes something. */
	tone?: 'danger' | 'default';
	type?: 'item';
	onSelect?: () => void;
}

/**
 * A row of small choices under a label: colours, icons. Each shows its `leading` or its
 * icon alone; its label names it for a screen reader and on hover.
 */
export interface ContextMenuRow {
	items: ContextMenuAction[];
	label: string;
	type: 'row';
	/**
	 * The label names the row and is not drawn: in a submenu whose own name already says
	 * it.
	 */
	isLabelHidden?: boolean;
	/** `lg`: six to a line, with room for a picture and not only for an icon. */
	size?: 'lg' | 'md';
}

/**
 * Two or more ways to go on, of which one shows: joined buttons, and under them what the
 * pressed one holds. Pressing one chooses nothing and leaves the menu open.
 */
export interface ContextMenuModes {
	/** What the buttons choose between, for a screen reader. */
	label: string;
	modes: Array<{ id: string; items: ContextMenuItem[]; label: string }>;
	type: 'modes';
	/** The one that shows first; the first of them when it is not said. */
	initial?: string;
}

/**
 * A row that opens another menu beside it: a family of actions under one name («Move to»,
 * «Copy as»). A submenu may hold others. With nothing in it, its row is disabled.
 */
export interface ContextMenuSubmenu {
	items: ContextMenuItem[];
	label: string;
	type: 'submenu';
	disabled?: boolean;
	icon?: IconName;
	/** The kind of action it is, when its icon does not tell it; `null` is none. */
	iconTone?: MenuTone | null;
	/** Drawn in place of the icon: a swatch of color, a small picture. */
	leading?: ReactNode;
}

/**
 * What a context menu holds: actions, lines between them, named groups of actions, rows of
 * small choices, modes that change what is under them and submenus.
 */
export type ContextMenuItem =
	| ContextMenuAction
	| ContextMenuModes
	| ContextMenuRow
	| ContextMenuSubmenu
	| { items: ContextMenuItem[]; label: string; type: 'group' }
	| { type: 'separator' };

/** Where a context menu opens: the pointer of an event, or the element a key opened it from. */
export type ContextMenuAt =
	| Element
	| {
			clientX: number;
			clientY: number;
			preventDefault?: () => void;
			target?: EventTarget | null;
	  };

export interface ContextMenuOptions {
	/** The name of the menu, for who does not see it. */
	label?: string;
}

/** A context menu on screen. */
export interface OpenContextMenu {
	/** One per opening: a menu opened again is a new one. */
	id: number;
	anchor: { current: PopupAnchor };
	/** What had the focus when it opened, and gets it back when it closes. */
	back: Element | null;
	/** Opened at the pointer, not under an element. */
	isPoint: boolean;
	items: readonly ContextMenuItem[];
	label: string | undefined;
	/** What it was opened on, when it is known: it goes when that is scrolled away. */
	opener: Element | undefined;
}

const listeners = new Set<() => void>();
let current: OpenContextMenu | null = null;
let lastId = 0;

const emit = (next: OpenContextMenu | null) => {
	current = next;

	for (const listener of listeners) listener();
};

/**
 * Opens the menu of a right click, as the grid draws its own: at the pointer, or
 * under an element when a key asked for it. Callable from any handler: the
 * ContextMenuHost of the app shows it. The menu of the browser is prevented; a
 * list with nothing in it opens nothing (and leaves the menu of the browser).
 *
 * @example
 * ```tsx
 * <li onContextMenu={(event) => showContextMenu(event, [
 *   { id: 'rename', icon: 'edit', label: 'Rename', hint: 'F2', onSelect: rename },
 *   { type: 'submenu', icon: 'arrow-right', label: 'Move to', items: [
 *     { id: 'left', icon: 'panel-left', label: 'Left bar', onSelect: moveLeft },
 *   ] },
 *   { type: 'separator' },
 *   { id: 'close', icon: 'close', label: 'Close', tone: 'danger', onSelect: close },
 * ])} />
 * ```
 *
 * @param at - the event of the right click, or the element the menu hangs from
 * @param items - its actions, lines, groups and submenus
 * @param options - its name
 */
export const showContextMenu = (
	at: ContextMenuAt,
	items: readonly ContextMenuItem[],
	options: ContextMenuOptions = {},
) => {
	if (items.length === 0) return;

	const isPoint = !(at instanceof Element);
	const target = isPoint ? at.target : at;
	let anchor: PopupAnchor = at as Element;

	if (!(at instanceof Element)) {
		at.preventDefault?.();

		// a point is an anchor of no size: the popup places itself as for an element
		const point = new DOMRect(at.clientX, at.clientY, 0, 0);

		anchor = { getBoundingClientRect: () => point };
	}

	emit({
		id: ++lastId,
		anchor: { current: anchor },
		// opened over another menu, the focus goes back to what had it before the first
		back: current ? current.back : document.activeElement,
		isPoint,
		items,
		label: options.label,
		opener: target instanceof Element ? target : undefined,
	});
};

/**
 * Closes the context menu, if one is open. The focus stays where it is.
 */
export const closeContextMenu = () => {
	if (current) emit(null);
};

/** The store ContextMenuHost reads: the menu on screen, or none. */
export const contextMenuStore = {
	getSnapshot: () => current,
	subscribe: (listener: () => void) => {
		listeners.add(listener);

		return () => {
			listeners.delete(listener);
		};
	},
};
