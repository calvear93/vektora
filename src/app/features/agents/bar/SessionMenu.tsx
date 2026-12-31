import { DropdownMenu, Icon } from '#libs/ui-core';
import { type ReactNode } from 'react';
import { MenuEntry } from '../../menus/menu.model.ts';
import styles from './SessionMenu.module.css';

interface SessionMenuProps {
	disabled: boolean;
	/** What it is about: its name for who cannot see it. */
	label: string;
	options: ReadonlyArray<{ label: string; value: string; hint?: string }>;
	/** What the button says. */
	text: string;
	title: string;
	value: string | undefined;
	/** Draws a value: its icon, in its colour. */
	draw: (value: string) => NonNullable<ReactNode>;
	onChoose: (value: string) => void;
}

/**
 * One of the choices of a session: what it is now, with its mark, and the others in a
 * menu, each with its own.
 *
 * @param props - session menu props
 *
 * @returns session menu
 */
export const SessionMenu = ({
	disabled,
	draw,
	label,
	onChoose,
	options,
	text,
	title,
	value,
}: SessionMenuProps) => (
	<DropdownMenu
		label={label}
		renderTrigger={(props) => (
			<button
				{...props}
				aria-label={`${label}: ${text}`}
				className={styles.choice}
				data-value={value}
				disabled={disabled}
				title={title}
				type='button'
			>
				{draw(value ?? '')}
				<span>{text}</span>
				<Icon name='chevron-down' size='sm' />
			</button>
		)}
	>
		{options.map((option) => (
			<MenuEntry
				aria-current={option.value === value || undefined}
				key={option.value}
				leading={draw(option.value)}
				onSelect={() => onChoose(option.value)}
			>
				<span className={styles.option}>
					<span>{option.label}</span>
					{option.hint && (
						<span className={styles.optionHint}>{option.hint}</span>
					)}
					{option.value === value && <Icon name='check' size='sm' />}
				</span>
			</MenuEntry>
		))}
	</DropdownMenu>
);
