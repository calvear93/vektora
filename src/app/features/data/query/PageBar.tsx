import { Button, Select } from '#libs/ui-core';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type Look, PAGE_ROWS } from '../look.model.ts';
import styles from './QueryPane.module.css';

export interface PageBarProps {
	/** How many rows this page has. */
	count: number;
	/** Whether it was cut before all its rows came: by the limit of the editor, or its size. */
	isCut: boolean;
	isRunning: boolean;
	look: Look;
	/** Asks the server for another page. */
	onPage: (change: Partial<Look>) => void;
}

/**
 * The page of a table that is on show, and the way to the others. How many there are is not
 * said: to count the rows of a large table is as slow as to read it.
 *
 * @param props - page bar props
 *
 * @returns page bar
 */
export const PageBar = ({
	count,
	isCut,
	isRunning,
	look,
	onPage,
}: PageBarProps) => {
	const texts = useAppTexts().data.pages;
	const { offset = 0, rows = count } = look;
	const hasMore = isCut || count >= rows;
	const isLoose = offset > 0 && !look.order?.length;
	const sizes = (PAGE_ROWS as readonly number[]).includes(rows)
		? PAGE_ROWS
		: [rows, ...PAGE_ROWS].toSorted((one, other) => one - other);

	return (
		<nav aria-label={texts.title} className={styles.pages}>
			<Button
				disabled={isRunning || offset === 0}
				icon='chevrons-left'
				iconOnly
				onClick={() => onPage({ offset: 0 })}
				size='sm'
				variant='ghost'
			>
				{texts.first}
			</Button>
			<Button
				disabled={isRunning || offset === 0}
				icon='chevron-left'
				iconOnly
				onClick={() => onPage({ offset: Math.max(0, offset - rows) })}
				size='sm'
				variant='ghost'
			>
				{texts.previous}
			</Button>
			<span aria-live='polite'>
				{count === 0
					? texts.past
					: hasMore
						? texts.rows(offset + 1, offset + count)
						: texts.lastRows(offset + 1, offset + count)}
			</span>
			{isLoose && <small title={texts.looseHint}>{texts.loose}</small>}
			<Button
				disabled={isRunning || !hasMore}
				icon='chevron-right'
				iconOnly
				onClick={() =>
					// after the last one that came, not after the ones that were asked
					onPage({ offset: offset + count })
				}
				size='sm'
				variant='ghost'
			>
				{texts.next}
			</Button>
			<Select
				aria-label={texts.size}
				disabled={isRunning}
				onChange={({ target }) =>
					onPage({ offset: 0, rows: Number(target.value) })
				}
				options={sizes.map((size) => ({
					label: texts.sizeOf(size),
					value: String(size),
				}))}
				size='sm'
				truncate
				value={String(rows)}
			/>
		</nav>
	);
};
