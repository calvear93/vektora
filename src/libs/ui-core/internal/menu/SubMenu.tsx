import { type ReactNode, use, useEffect, useId, useRef } from 'react';
import { type IconName } from '../../icon/icon.registry.ts';
import { Icon } from '../../icon/Icon.tsx';
import { cx } from '../cx.ts';
import { Popup } from '../popup/Popup.tsx';
import { type MenuTone, menuTone } from './icon-tones.ts';
import { MenuLevelContext } from './menu-level.context.ts';
import { firstMenuItem, MenuLevel } from './MenuLevel.tsx';
import styles from './SubMenu.module.css';

/**
 * The first item of a submenu lines up with its row: the padding and the edge of its panel
 * are above it.
 */
const TOP_OFFSET = -7;

/**
 * A row of a menu that opens another menu beside it, as a desktop does: an arrow at its
 * end says so. It opens when the pointer rests on the row, at once with a press, and with
 * the arrow towards the end of the line, Enter or Space, which move the focus to its first
 * item. Beside the row, towards the end of the line, or on the other side when it does not
 * fit there. Inside a MenuLevel, which keeps one open at a time.
 *
 * @returns the row and, while it is open, its menu
 */
export const SubMenu = ({
	children,
	className,
	disabled = false,
	icon,
	iconTone,
	itemClassName,
	label,
	leading,
	leadingClassName,
}: SubMenuProps) => {
	const id = useId();
	const menuId = `${id}-menu`;
	const row = useRef<HTMLButtonElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const level = use(MenuLevelContext);
	const open = level?.open?.id === id && !disabled ? level.open : undefined;
	const withFocus = open?.withFocus ?? false;

	// opened with a key, the focus goes into it
	useEffect(() => {
		if (withFocus) firstMenuItem(list.current)?.focus();
	}, [withFocus]);

	return (
		<>
			<button
				aria-controls={open ? menuId : undefined}
				aria-disabled={disabled || undefined}
				aria-expanded={open !== undefined}
				aria-haspopup='menu'
				className={itemClassName}
				data-submenu={id}
				onClick={disabled ? undefined : () => level?.show(id)}
				ref={row}
				role='menuitem'
				tabIndex={-1}
				type='button'
			>
				{leading === undefined ? (
					icon && (
						<Icon
							className={leadingClassName}
							data-tone={menuTone(icon, iconTone)}
							name={icon}
							size='sm'
						/>
					)
				) : (
					<span className={leadingClassName}>{leading}</span>
				)}
				{label}
				<span className={styles.arrow}>
					<Icon
						className={styles.arrowIcon}
						name='chevron-right'
						size='sm'
					/>
				</span>
			</button>

			<Popup
				anchor={row}
				className={cx(styles.panel, className)}
				open={open !== undefined}
				side={open?.side}
				topOffset={TOP_OFFSET}
			>
				<MenuLevel
					aria-label={label}
					id={menuId}
					onLeave={() => {
						level?.show(null);
						row.current?.focus();
					}}
					ref={list}
				>
					{children}
				</MenuLevel>
			</Popup>
		</>
	);
};

export interface SubMenuProps {
	/** The items of the submenu. */
	children: ReactNode;
	/** The text of the row, and the name of its menu. */
	label: string;
	/** Of the panel of the submenu. */
	className?: string;
	/** The row stays visible and reachable, and opens nothing. */
	disabled?: boolean;
	icon?: IconName;
	/** The kind of action it is, when its icon does not tell it. */
	iconTone?: MenuTone | null;
	/** Of the row: the class of an item of the menu it is in. */
	itemClassName?: string;
	/** Drawn in the place of the icon. */
	leading?: ReactNode;
	/** Of the icon of the row, or of what stands in its place. */
	leadingClassName?: string;
}
