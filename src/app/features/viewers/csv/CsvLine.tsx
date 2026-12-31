import { memo, type ReactNode } from 'react';
import { type PlacedColumn, ROW } from './csv-layout.hook.ts';
import { type ColumnFacts, reshapeDate } from './csv.kinds.ts';
import { type CsvSource, valueAt, widthOf } from './csv.source.ts';
import styles from './CsvView.module.css';

/** How many colours the columns take, in turn. */
export const RAINBOW = 5;

/**
 * What tells a cell apart: where it is drawn, its colour and its side.
 *
 * @param column - its column
 * @param facts - what is known of it
 * @param hasRainbow - whether each column has a colour
 *
 * @returns the attributes and the style of the cell
 */
export const cellLook = (
	{ index, left, look }: PlacedColumn,
	facts: ColumnFacts,
	hasRainbow: boolean,
) => ({
	'data-figure': facts.kind === 'number' || undefined,
	'data-pinned': look.isPinned || undefined,
	'data-rainbow': hasRainbow ? index % RAINBOW : undefined,
	style: look.isPinned
		? { insetInlineStart: `calc(var(--number) + ${left}px)` }
		: undefined,
});

export interface CsvLineProps {
	/** Its place among the rows on show. */
	at: number;
	drawn: readonly PlacedColumn[];
	factsOf: (column: number) => ColumnFacts;
	hasRainbow: boolean;
	line: number;
	/** The number it is told by. */
	number: number;
	pinned: readonly PlacedColumn[];
	source: CsvSource;
	/** How many fields it should have. */
	width: number;
	/** The columns of it that are selected, by their places; none, with -1. */
	from: number;
	to: number;
	oddLabel: string;
}

/**
 * A row of a CSV. It is drawn again when what it says or what is selected of it changes,
 * and not when another one does.
 */
export const CsvLine = memo(
	({
		at,
		drawn,
		factsOf,
		from,
		hasRainbow,
		line,
		number,
		oddLabel,
		pinned,
		source,
		to,
		width,
	}: CsvLineProps) => {
		const isOdd = widthOf(source, line) !== width;
		const cell = (column: PlacedColumn): ReactNode => {
			const { index, look, place } = column;
			const text = valueAt(source, line, index);
			const facts = factsOf(index);
			const shown =
				look.shape && facts.kind === 'date'
					? (reshapeDate(text, facts.date, look.shape) ?? text)
					: text;

			return (
				<span
					aria-colindex={index + 1}
					aria-selected={place >= from && place <= to}
					className={styles.cell}
					data-place={place}
					key={index}
					role='gridcell'
					title={text}
					{...cellLook(column, facts, hasRainbow)}
				>
					{shown}
				</span>
			);
		};

		return (
			<div
				aria-rowindex={at + 2}
				className={styles.row}
				data-row={at}
				role='row'
				style={{ insetBlockStart: (at + 1) * ROW }}
			>
				<span
					aria-hidden
					className={styles.number}
					data-odd={isOdd || undefined}
					title={isOdd ? oddLabel : undefined}
				>
					{number}
				</span>
				{pinned.map(cell)}
				<span aria-hidden />
				{drawn.map(cell)}
				<span aria-hidden />
			</div>
		);
	},
);

CsvLine.displayName = 'CsvLine';
