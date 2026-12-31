import { Icon, Popover } from '#libs/ui-core';
import { type ReactNode } from 'react';
import styles from './AgentBar.module.css';

/** One of the things a session runs with, and what it can be changed to. */
export interface SessionPart {
	id: 'effort' | 'mode' | 'model';
	/** Draws a value: its icon, in its colour. */
	draw: (value: string) => ReactNode;
	label: string;
	options: ReadonlyArray<{ label: string; value: string; hint?: string }>;
	/** What it is now, in words; empty when that is not known: the button leaves it out. */
	text: string;
	/** What changing it does, or why it cannot be changed now. */
	title: string;
	value: string | undefined;
	isDisabled?: boolean;
	onChoose: (value: string) => void;
}

export interface SessionChipProps {
	/** The name of what it shows, for who cannot see it. */
	label: string;
	parts: readonly SessionPart[];
	/** What is under them: who they are of, and what else can be done. */
	footer?: ReactNode;
}

/**
 * What a session runs with, in one button; pressed, a column for each part to change it.
 * It stays open, to change more than one.
 *
 * @param props - session chip props
 *
 * @returns session chip; nothing for a session with no part to tell
 */
export const SessionChip = ({ footer, label, parts }: SessionChipProps) => {
	const [first] = parts;

	if (!first) return null;

	const known = parts.filter(({ text }) => text);
	const said = known.map(({ text }) => text).join(' · ');

	return (
		<Popover
			className={styles.session}
			label={label}
			renderTrigger={(props) => (
				<button
					{...props}
					{...Object.fromEntries(
						parts.map(({ id, value }) => [`data-${id}`, value]),
					)}
					aria-label={said ? `${label}: ${said}` : label}
					className={styles.chip}
					title={known
						.map((part) => `${part.label}: ${part.text}`)
						.join('\n')}
					type='button'
				>
					{first.draw(first.value ?? '')}
					{known.map(({ id, text }) => (
						<span className={styles.said} key={id}>
							{text}
						</span>
					))}
					<Icon name='chevron-down' size='sm' />
				</button>
			)}
		>
			<div className={styles.parts}>
				{parts.map((part) => (
					<div
						aria-label={part.label}
						className={styles.part}
						key={part.id}
						role='group'
					>
						<p title={part.title}>{part.label}</p>
						{part.options.map(({ hint, label: name, value }) => (
							<button
								aria-pressed={value === part.value}
								disabled={part.isDisabled}
								key={value}
								onClick={() => part.onChoose(value)}
								title={part.isDisabled ? part.title : hint}
								type='button'
							>
								{part.draw(value)}
								{name}
								{value === part.value && (
									<Icon name='check' size='sm' />
								)}
							</button>
						))}
					</div>
				))}
			</div>
			{footer && <div className={styles.under}>{footer}</div>}
		</Popover>
	);
};
