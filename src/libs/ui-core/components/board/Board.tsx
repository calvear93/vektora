import { type ReactNode, type RefObject, useId } from 'react';
import { useTexts } from '../../i18n/texts.hook.ts';
import { type IconName } from '../../icon/icon.registry.ts';
import { Icon } from '../../icon/Icon.tsx';
import { cx } from '../../internal/cx.ts';
import { Modal } from '../../internal/modal/Modal.tsx';
import styles from './Board.module.css';

/**
 * A wide window over the page to look for something among many and work on it: its name
 * and its tools on top, what there is to choose from at one side, and the chosen one
 * beside it. Each part scrolls on its own. Modal, as a Dialog: the focus stays inside
 * and goes back to what opened it.
 *
 * For a short task use Dialog, and for the settings of the app SettingsDialog. On a
 * narrow window the side goes on top of the rest.
 *
 * @example
 * ```tsx
 * <Board
 *   icon='history'
 *   open={isOpen}
 *   onOpenChange={setOpen}
 *   side={<VirtualList … />}
 *   title='Local history'
 *   tools={<Input aria-label='Find' />}
 * >
 *   <Detail />
 * </Board>
 * ```
 *
 * @returns board
 */
export const Board = ({
	children,
	className,
	foot,
	icon,
	initialFocus,
	onOpenChange,
	open,
	side,
	sideLabel,
	size = 'lg',
	title,
	tools,
}: BoardProps) => {
	const id = useId();
	const { close } = useTexts().dialog;

	return (
		<Modal
			aria-labelledby={`${id}-title`}
			initialFocus={initialFocus}
			onOpenChange={onOpenChange}
			open={open}
		>
			<div
				className={cx(styles.board, className)}
				data-size={size}
				data-with-side={side !== undefined || undefined}
			>
				<header className={styles.head}>
					{icon && (
						<Icon className={styles.icon} name={icon} size='md' />
					)}
					<h2 className={styles.title} id={`${id}-title`}>
						{title}
					</h2>
					<div className={styles.tools}>{tools}</div>
					<button
						aria-label={close}
						title={close}
						className={styles.close}
						onClick={() => onOpenChange(false)}
						type='button'
					>
						<Icon name='close' size='sm' />
					</button>
				</header>
				{side !== undefined && (
					<section aria-label={sideLabel} className={styles.side}>
						{side}
					</section>
				)}
				<div className={styles.main}>{children}</div>
				{foot && <footer className={styles.foot}>{foot}</footer>}
			</div>
		</Modal>
	);
};

export interface BoardProps {
	open: boolean;
	/** Names the window. */
	title: ReactNode;
	/** The chosen one, or all there is without a side. */
	children?: ReactNode;
	className?: string;
	/** What is done with it, at the bottom. */
	foot?: ReactNode;
	icon?: IconName;
	/** What has the keyboard when it opens; the first field when nothing is said. */
	initialFocus?: RefObject<HTMLElement | null>;
	/** What there is to choose from. */
	side?: ReactNode;
	/** Names the side for a screen reader. */
	sideLabel?: string;
	/** How large it is: `lg` for a list and its detail, `xl` for what needs the room. */
	size?: 'lg' | 'xl';
	/** A search, a filter or buttons, beside the name. */
	tools?: ReactNode;
	onOpenChange: (open: boolean) => void;
}
