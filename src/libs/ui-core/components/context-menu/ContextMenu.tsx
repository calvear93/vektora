import {
	type KeyboardEvent,
	type ReactNode,
	useEffect,
	useId,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react';
import { Icon } from '../../icon/Icon.tsx';
import { cx } from '../../internal/cx.ts';
import { menuTone } from '../../internal/menu/icon-tones.ts';
import { MENU_ITEMS, MenuLevel } from '../../internal/menu/MenuLevel.tsx';
import { SubMenu } from '../../internal/menu/SubMenu.tsx';
import { Popup } from '../../internal/popup/Popup.tsx';
import { usePanelDismiss } from '../../internal/use-panel-dismiss.hook.ts';
import {
	closeContextMenu,
	type ContextMenuAction,
	type ContextMenuItem,
	type ContextMenuModes,
	contextMenuStore,
	type OpenContextMenu,
} from './context-menu.store.ts';
import menuStyles from '../dropdown-menu/DropdownMenu.module.css';
import styles from './ContextMenu.module.css';

export {
	closeContextMenu,
	type ContextMenuAction,
	type ContextMenuAt,
	type ContextMenuItem,
	type ContextMenuModes,
	type ContextMenuOptions,
	type ContextMenuRow,
	type ContextMenuSubmenu,
	showContextMenu,
} from './context-menu.store.ts';

/** Gives the focus back to what had it before the menu. */
const refocus = ({ back }: OpenContextMenu) => {
	if (back instanceof HTMLElement && back.isConnected) back.focus();
};

interface ActionProps {
	action: ContextMenuAction;
	onSelect: (action: ContextMenuAction) => void;
}

const Action = ({ action, onSelect }: ActionProps) => {
	const {
		badge,
		checked,
		disabled = false,
		hint,
		icon,
		iconTone,
		isSwitch = false,
		label,
		leading,
	} = action;
	const isChoice = checked !== undefined;

	return (
		<button
			aria-checked={isChoice ? checked : undefined}
			aria-disabled={disabled || undefined}
			className={cx(
				menuStyles.item,
				action.tone === 'danger' && menuStyles.danger,
			)}
			data-id={action.id}
			onClick={disabled ? undefined : () => onSelect(action)}
			role={isChoice ? 'menuitemcheckbox' : 'menuitem'}
			tabIndex={-1}
			type='button'
		>
			{leading === undefined ? (
				icon && (
					<Icon
						className={menuStyles.icon}
						data-tone={menuTone(icon, iconTone)}
						name={icon}
						size='sm'
					/>
				)
			) : (
				<span className={styles.leading}>{leading}</span>
			)}
			{label}
			{hint && <span className={styles.hint}>{hint}</span>}
			{badge !== undefined && (
				<span className={styles.badge}>{badge}</span>
			)}
			{isChoice &&
				(isSwitch ? (
					<span aria-hidden className={menuStyles.track} />
				) : (
					<span className={styles.check}>
						{checked && <Icon name='check' size='sm' />}
					</span>
				))}
		</button>
	);
};

/**
 * A choice of a row: its mark alone, named by its label.
 *
 * @param props - the choice and what selects it
 *
 * @returns the button of the choice
 */
const Choice = ({ action, onSelect }: ActionProps) => {
	const { checked = false, disabled = false, icon, label, leading } = action;

	return (
		<button
			aria-checked={checked}
			aria-disabled={disabled || undefined}
			aria-label={label}
			className={styles.choice}
			data-id={action.id}
			onClick={disabled ? undefined : () => onSelect(action)}
			role='menuitemcheckbox'
			tabIndex={-1}
			title={label}
			type='button'
		>
			{leading ?? (icon && <Icon name={icon} size='sm' />)}
		</button>
	);
};

interface GroupProps {
	children: ReactNode;
	label: string;
	/** The label names the group and is not drawn. */
	isLabelHidden?: boolean;
}

const Group = ({ children, isLabelHidden = false, label }: GroupProps) => {
	const labelId = useId();

	if (isLabelHidden)
		return (
			<div aria-label={label} role='group'>
				{children}
			</div>
		);

	return (
		<div aria-labelledby={labelId} role='group'>
			<div className={menuStyles.groupLabel} id={labelId}>
				{label}
			</div>
			{children}
		</div>
	);
};

interface ModesProps {
	choice: ContextMenuModes;
	/** Draws the entries of a mode. */
	draw: (items: readonly ContextMenuItem[]) => ReactNode;
}

/**
 * The buttons of the modes, and the entries of the one that shows.
 *
 * @param props - the modes and what draws their entries
 *
 * @returns the modes
 */
const Modes = ({ choice, draw }: ModesProps) => {
	const [current, setCurrent] = useState(choice.initial);
	const shown =
		choice.modes.find(({ id }) => id === current) ?? choice.modes[0];

	return (
		<>
			<div
				aria-label={choice.label}
				className={styles.modes}
				data-row
				role='group'
			>
				{choice.modes.map(({ id, label }) => (
					<button
						aria-checked={id === shown.id}
						className={styles.mode}
						data-id={id}
						key={id}
						onClick={() => setCurrent(id)}
						role='menuitemradio'
						tabIndex={-1}
						type='button'
					>
						{label}
					</button>
				))}
			</div>
			{draw(shown.items)}
		</>
	);
};

interface EntriesProps {
	items: readonly ContextMenuItem[];
	onSelect: (action: ContextMenuAction) => void;
}

const Entries = ({ items, onSelect }: EntriesProps) =>
	items.map((item, index) => {
		if (item.type === 'separator')
			return (
				<div
					className={menuStyles.separator}
					// a line has no name: its place tells it apart
					key={`separator-${index}`}
					role='separator'
				/>
			);

		if (item.type === 'row')
			return (
				<Group
					isLabelHidden={item.isLabelHidden}
					key={`row-${item.label}`}
					label={item.label}
				>
					<div className={styles.row} data-row data-size={item.size}>
						{item.items.map((choice) => (
							<Choice
								action={choice}
								key={choice.id}
								onSelect={onSelect}
							/>
						))}
					</div>
				</Group>
			);

		if (item.type === 'modes')
			return (
				<Modes
					choice={item}
					draw={(items) => (
						<Entries items={items} onSelect={onSelect} />
					)}
					key={`modes-${item.label}`}
				/>
			);

		if (item.type === 'submenu')
			return (
				<SubMenu
					className={styles.submenu}
					disabled={item.disabled || item.items.length === 0}
					icon={item.icon}
					iconTone={item.iconTone}
					itemClassName={menuStyles.item}
					key={`submenu-${item.label}`}
					label={item.label}
					leading={item.leading}
					leadingClassName={
						item.leading === undefined
							? menuStyles.icon
							: styles.leading
					}
				>
					<Entries items={item.items} onSelect={onSelect} />
				</SubMenu>
			);

		if (item.type === 'group')
			return (
				<Group key={`group-${item.label}`} label={item.label}>
					<Entries items={item.items} onSelect={onSelect} />
				</Group>
			);

		return <Action action={item} key={item.id} onSelect={onSelect} />;
	});

const Menu = ({ menu }: { menu: OpenContextMenu }) => {
	const panel = useRef<HTMLDivElement>(null);
	const { opener } = menu;
	const dismiss = usePanelDismiss({
		close: closeContextMenu,
		isOpen: true,
		root: panel,
	});

	// opening moves the focus into the menu
	useEffect(() => {
		const first = panel.current?.querySelector<HTMLElement>(
			`:is(${MENU_ITEMS}):not([aria-disabled="true"])`,
		);

		(
			first ?? panel.current?.querySelector<HTMLElement>('[role="menu"]')
		)?.focus();
	}, []);

	// a menu at a point does not follow what is under it: a resize closes it, and a
	// scroll of what it was opened on, not of something else that moves by itself; so
	// does the window that is left for another
	useEffect(() => {
		const handleScroll = ({ target }: Event) => {
			const isOwn =
				target instanceof Node && panel.current?.contains(target);
			const isElsewhere =
				opener !== undefined &&
				target instanceof Element &&
				!target.contains(opener);
			// a text field that takes its text into view moves nothing of the page: the
			// one a terminal keeps for the keyboard does it with each press
			const isField = target instanceof HTMLTextAreaElement;

			if (!isOwn && !isElsewhere && !isField) closeContextMenu();
		};

		window.addEventListener('scroll', handleScroll, true);
		window.addEventListener('resize', closeContextMenu);
		window.addEventListener('blur', closeContextMenu);

		return () => {
			window.removeEventListener('scroll', handleScroll, true);
			window.removeEventListener('resize', closeContextMenu);
			window.removeEventListener('blur', closeContextMenu);
		};
	}, [opener]);

	// the keys its levels leave: they move between their own items and open their submenus
	const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		// in a row of choices, the arrows across move along it
		if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
			const from = document.activeElement;
			const row = from?.closest('[data-row]');
			const next =
				event.key === 'ArrowRight'
					? (from?.nextElementSibling ?? row?.firstElementChild)
					: (from?.previousElementSibling ?? row?.lastElementChild);

			if (row && next instanceof HTMLElement) {
				event.preventDefault();
				next.focus();
			}

			return;
		}

		if (event.key === 'Tab') {
			event.preventDefault();
			closeContextMenu();
			refocus(menu);
		}

		// only the menu closes: not the dialog it may be over
		dismiss.closeOnEscape(
			event,
			menu.back instanceof HTMLElement && menu.back.isConnected
				? menu.back
				: null,
		);
	};

	const select = (action: ContextMenuAction) => {
		closeContextMenu();
		refocus(menu);
		action.onSelect?.();
	};

	return (
		<Popup
			align='start'
			anchor={menu.anchor}
			className={styles.menu}
			gap={menu.isPoint ? 2 : undefined}
			// its own menu is not the browser's
			onContextMenu={(event) => event.preventDefault()}
			onKeyDown={handleKeyDown}
			open
			ref={panel}
			side='bottom'
		>
			<MenuLevel aria-label={menu.label}>
				<Entries items={menu.items} onSelect={select} />
			</MenuLevel>
		</Popup>
	);
};

/**
 * Shows the context menus asked with `showContextMenu`. Mounted once, near the root
 * of the app. The menu is the one of a right click on the grid: at the pointer (or
 * under the element a key opened it from), the focus on its first action that is
 * not disabled. The arrows move between actions (Home and End jump), Escape closes
 * and gives the focus back to what had it; Tab, a press outside, a scroll, a resize
 * or the window losing the focus close it; choosing an action closes it, gives the
 * focus back and runs it.
 *
 * Modes change what is under them, and the menu stays open.
 *
 * A submenu opens beside its row (on the other side when it does not fit) when the
 * pointer rests on it, or with the arrow towards the end of the line, Enter or Space;
 * the arrow towards the start of the line or Escape close that submenu alone and give
 * the focus back to its row. One is open at a time, and choosing an action of any of
 * them closes the whole menu.
 *
 * @example
 * ```tsx
 * <UiProvider>
 *   <App />
 *   <ContextMenuHost />
 * </UiProvider>
 * ```
 *
 * @returns the menu on screen, or nothing
 */
export const ContextMenuHost = () => {
	const menu = useSyncExternalStore(
		contextMenuStore.subscribe,
		contextMenuStore.getSnapshot,
		() => null,
	);

	// a menu opened again is a new one: its place and its focus start over
	return menu ? <Menu key={menu.id} menu={menu} /> : null;
};
