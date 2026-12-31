import {
	type ComponentProps,
	type KeyboardEvent,
	type PointerEvent,
	useEffect,
	useRef,
	useState,
} from 'react';
import { mergeRefs } from '../merge-refs.ts';
import { moveRovingFocus } from '../roving-focus.ts';
import { MenuLevelContext, type OpenSubmenu } from './menu-level.context.ts';

/** What the keys of a menu move along: its actions, its choices and the rows of its submenus. */
export const MENU_ITEMS =
	'[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';

const LEVEL = '[data-menu-level]';

/** How long the pointer rests on the row of a submenu before it opens, in ms. */
const OPEN_DELAY = 180;

/**
 * How long a submenu stays once the pointer is on another item, in ms: the pointer on its
 * way to the submenu crosses the rows between them.
 */
const CLOSE_DELAY = 300;

/** Whether the element is in a right-to-left page or part of one. */
const isRtl = (element: Element) =>
	element.closest('[dir]')?.getAttribute('dir') === 'rtl';

/** The items of a level: those of the submenus it holds are not its own. */
const itemsOf = (level: Element) =>
	[...level.querySelectorAll<HTMLElement>(MENU_ITEMS)].filter(
		(item) => item.closest(LEVEL) === level,
	);

/** The submenu a row opens, when it is the row of one that is not disabled. */
const submenuOf = (item: HTMLElement | null) =>
	item?.getAttribute('aria-disabled') === 'true'
		? undefined
		: item?.dataset.submenu;

/**
 * The first item of a level of a menu that is not disabled: where the focus goes when it
 * opens.
 *
 * @param level - the element of the level
 *
 * @returns the item, or undefined when it has none to offer
 */
export const firstMenuItem = (level: Element | null) =>
	level
		? itemsOf(level).find(
				(item) => item.getAttribute('aria-disabled') !== 'true',
			)
		: undefined;

/**
 * One level of a menu: the list of a menu, or of one of its submenus. The arrows move
 * between its own items (Home and End jump), and it keeps one of its submenus open at a
 * time: the one whose row the pointer rests on, or the one a key opens (the arrow towards
 * the end of the line, Enter or Space on its row). A submenu closes alone, giving the focus
 * back to its row, with the arrow towards the start of the line or Escape.
 *
 * Used by ContextMenu and DropdownMenu, with SubMenu for the rows.
 *
 * @returns the list of the level
 */
export const MenuLevel = ({
	children,
	onLeave,
	ref,
	...props
}: MenuLevelProps) => {
	const list = useRef<HTMLDivElement>(null);
	const [open, setOpen] = useState<OpenSubmenu | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

	// a menu that leaves the page takes its wait with it
	useEffect(() => () => clearTimeout(timer.current), []);

	const show = (id: string | null, withFocus = false) => {
		const level = list.current;

		clearTimeout(timer.current);

		if (!level) return;

		// the focus of a submenu that closes goes back to its row: the keys keep a menu
		const row =
			open && open.id !== id
				? itemsOf(level).find(
						(item) => item.dataset.submenu === open.id,
					)
				: undefined;
		const menuId = row?.getAttribute('aria-controls');

		if (
			menuId &&
			document.getElementById(menuId)?.contains(document.activeElement)
		)
			row?.focus();

		setOpen(
			id === null
				? null
				: { id, side: isRtl(level) ? 'left' : 'right', withFocus },
		);
	};

	/** Opens or closes once the pointer has rested there: what it only crosses changes nothing. */
	const rest = (id: string | null) => {
		clearTimeout(timer.current);

		if (id === (open?.id ?? null)) return;

		timer.current = setTimeout(
			() => show(id),
			open ? CLOSE_DELAY : OPEN_DELAY,
		);
	};

	const handlePointerOver = (event: PointerEvent<HTMLDivElement>) => {
		const level = event.currentTarget;
		const target = event.target as Element;

		// in the submenu that is open: it stays, whatever the pointer crossed to get there
		if (target.closest(LEVEL) !== level) {
			clearTimeout(timer.current);

			return;
		}

		const item = target.closest<HTMLElement>(MENU_ITEMS);

		// a line or a label between items is no place to rest
		if (item) rest(submenuOf(item) ?? null);
	};

	const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const level = event.currentTarget;
		const from = event.target as HTMLElement;

		// a key of a submenu: that level took it, or left it to the whole menu
		if (from.closest(LEVEL) !== level) return;

		const [inKey, outKey] = isRtl(level)
			? ['ArrowLeft', 'ArrowRight']
			: ['ArrowRight', 'ArrowLeft'];
		const submenu = submenuOf(from);

		if (
			submenu !== undefined &&
			(event.key === inKey || event.key === 'Enter' || event.key === ' ')
		) {
			event.preventDefault();
			event.stopPropagation();
			show(submenu, true);

			return;
		}

		// only this level closes; in a row of choices the arrows across move along it
		if (
			onLeave &&
			(event.key === 'Escape' ||
				(event.key === outKey && !from.closest('[data-row]')))
		) {
			event.preventDefault();
			event.stopPropagation();
			onLeave();

			return;
		}

		const target = moveRovingFocus(event, {
			container: level,
			orientation: 'vertical',
			selector: MENU_ITEMS,
			filter: (item) => item.closest(LEVEL) === level,
		});

		if (!target) return;

		event.stopPropagation();

		// the keys went on to another item: the submenu the pointer had opened goes
		if (open && target.dataset.submenu !== open.id) show(null);
	};

	return (
		<MenuLevelContext value={{ open, show }}>
			<div
				{...props}
				data-menu-level=''
				onKeyDown={handleKeyDown}
				// out of the menu, nothing is about to open; what is open stays
				onPointerLeave={() => clearTimeout(timer.current)}
				onPointerOver={handlePointerOver}
				ref={mergeRefs(list, ref)}
				role='menu'
				// the focus has a place in a menu with nothing to offer, and after a
				// press between its items
				tabIndex={-1}
			>
				{children}
			</div>
		</MenuLevelContext>
	);
};

export interface MenuLevelProps extends Omit<
	ComponentProps<'div'>,
	'onKeyDown' | 'onPointerLeave' | 'onPointerOver' | 'role' | 'tabIndex'
> {
	/**
	 * Closes this level alone and gives the focus back to its row: the level of a submenu.
	 * The first level of a menu has none: its Escape closes the whole menu.
	 */
	onLeave?: () => void;
}
