import { VirtualList } from '#libs/ui-core';
import { type CSSProperties, useState } from 'react';
import {
	type JsonTable as Table,
	isBranch,
	plainText,
} from './json-tree.model.ts';
import styles from './Answer.module.css';

/** How many rows say how wide a column is, and how wide it may be, in characters. */
const MEASURED = 80;
const WIDEST = 42;
const NARROWEST = 6;

/** A value in a cell: what holds others, in one line. */
const cell = (value: unknown) =>
	value === undefined
		? ''
		: isBranch(value)
			? JSON.stringify(value)
			: plainText(value);

/** Two values in order: numbers by how much they are, the rest by how they are written. */
const compare = (a: unknown, b: unknown) =>
	typeof a === 'number' && typeof b === 'number'
		? a - b
		: cell(a).localeCompare(cell(b), undefined, { numeric: true });

/**
 * A list of things as a table: a column to each field. A press on the name of one puts
 * them in order by it, then the other way round, then as they came.
 *
 * @param props - the table
 * @param props.label - what it is of, for who cannot see it
 * @param props.table - its columns and rows
 *
 * @returns table
 */
export const JsonTable = ({
	label,
	table: { columns, rows },
}: {
	label: string;
	table: Table;
}) => {
	const [order, setOrder] = useState<{ by: string; isDown: boolean } | null>(
		null,
	);
	const sorted = rows.map((row, at) => ({ at, row }));

	if (order)
		sorted.sort(
			(a, b) =>
				compare(a.row[order.by], b.row[order.by]) *
				(order.isDown ? -1 : 1),
		);

	const widths = columns.map((name) =>
		Math.min(
			Math.max(
				name.length + 2,
				NARROWEST,
				...rows
					.slice(0, MEASURED)
					.map((row) => cell(row[name]).length + 1),
			),
			WIDEST,
		),
	);

	const tracks = widths.map((width) => `minmax(${width}ch, ${width}fr)`);

	return (
		<div className={styles.lines}>
			<div
				aria-label={label}
				aria-rowcount={rows.length + 1}
				className={styles.table}
				role='table'
				style={
					{
						'--columns': `4ch ${tracks.join(' ')}`,
					} as CSSProperties
				}
			>
				<div className={styles.tableHead} role='row'>
					<span role='columnheader' />
					{columns.map((name) => (
						<span
							aria-sort={
								order?.by === name
									? order.isDown
										? 'descending'
										: 'ascending'
									: undefined
							}
							key={name}
							role='columnheader'
						>
							<button
								onClick={() =>
									setOrder((held) => {
										if (held?.by !== name)
											return { by: name, isDown: false };

										return held.isDown
											? null
											: { by: name, isDown: true };
									})
								}
								type='button'
							>
								{name}
								{order?.by === name &&
									(order.isDown ? ' ↓' : ' ↑')}
							</button>
						</span>
					))}
				</div>
				<VirtualList
					as='div'
					itemKey={({ at }) => String(at)}
					items={sorted}
					renderRow={({ at, row }, place) => (
						<div
							aria-rowindex={place['aria-posinset'] + 1}
							className={styles.tableRow}
							data-row={place['data-row']}
							role='row'
						>
							<span className={styles.place} role='cell'>
								{at + 1}
							</span>
							{columns.map((name) => (
								<span
									data-type={typeof row[name]}
									key={name}
									role='cell'
									title={cell(row[name])}
								>
									{cell(row[name])}
								</span>
							))}
						</div>
					)}
					role='rowgroup'
				/>
			</div>
		</div>
	);
};
