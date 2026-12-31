import { Highlight, Icon, IconTile, Kbd, StatusDot } from '#libs/ui-core';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type SearchItem } from './omnisearch.model.ts';
import styles from './Omnisearch.module.css';

export interface ResultRowProps {
	id: string;
	/** Whether the keys are on it. */
	isActive: boolean;
	item: SearchItem;
	/** What was looked for: it is marked in the row. */
	query: string;
	onChoose: (isAlternative: boolean) => void;
	onPoint: () => void;
	/** Takes it out of its list, when it can be. */
	onRemove?: () => void;
}

/**
 * A result: its icon in the colour of its kind, its name with what was looked for
 * marked, what it is and where, and how it is right now, in words beside a dot.
 *
 * @param props - result row props
 *
 * @returns result row
 */
export const ResultRow = ({
	id,
	isActive,
	item,
	onChoose,
	onPoint,
	onRemove,
	query,
}: ResultRowProps) => {
	const texts = useAppTexts().search;
	const { color, detail, icon, keys, kind, label, leading, state } = item;
	const isText = kind === 'file-text' || kind === 'terminal-text';
	const isMore = kind === 'more';
	const name = texts.kinds[kind];

	return (
		// the keys are of the field, which says which row they are on
		// eslint-disable-next-line jsx-a11y/click-events-have-key-events
		<li
			aria-disabled={item.disabled || undefined}
			aria-selected={isActive}
			className={styles.row}
			data-kind={kind}
			id={id}
			onClick={(event) => onChoose(event.ctrlKey || event.metaKey)}
			// the field keeps the keyboard
			onMouseDown={(event) => event.preventDefault()}
			onPointerMove={onPoint}
			role='option'
		>
			<span aria-hidden className={styles.leading}>
				{leading ??
					(isMore ? (
						<Icon name={icon ?? 'arrow-right'} size='sm' />
					) : (
						<IconTile
							className={styles.tile}
							color={color}
							icon={icon ?? 'file'}
						/>
					))}
			</span>
			<span className={styles.words} data-stacked={isText || undefined}>
				<span className={styles.label}>
					<Highlight query={isMore ? '' : query} text={label} />
				</span>{' '}
				{(name || detail) && (
					<span className={styles.about} title={detail}>
						{name}
						{name && detail && ' · '}
						{detail && (
							<Highlight
								query={isMore ? '' : query}
								text={detail}
							/>
						)}
					</span>
				)}
			</span>
			{state && (
				<span className={styles.state} data-tone={state.tone}>
					<StatusDot pulse={state.isLive} tone={state.tone} />
					{state.label}
				</span>
			)}
			{keys && <Kbd className={styles.keys}>{keys}</Kbd>}
			{item.remove && (
				// with the keyboard it is a key of the field
				<button
					aria-label={`${item.remove.label}: ${label}`}
					className={styles.remove}
					onClick={(event) => {
						event.stopPropagation();
						onRemove?.();
					}}
					tabIndex={-1}
					title={item.remove.label}
					type='button'
				>
					<Icon name='close' size='sm' />
				</button>
			)}
		</li>
	);
};
