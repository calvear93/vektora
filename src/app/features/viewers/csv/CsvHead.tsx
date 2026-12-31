import { Icon } from '#libs/ui-core';
import { type PointerEvent, useRef } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type CsvLayout, type PlacedColumn } from './csv-layout.hook.ts';
import { type CsvFilters, type CsvSort } from './csv.arrange.ts';
import { type ColumnFacts } from './csv.kinds.ts';
import { cellLook } from './CsvLine.tsx';
import styles from './CsvView.module.css';

/** The least width of a column, in pixels, and how much an arrow changes it. */
const LEAST_WIDTH = 40;
const KEY_STEP = 16;

export interface CsvHeadProps {
	factsOf: (column: number) => ColumnFacts;
	filters: CsvFilters;
	hasRainbow: boolean;
	layout: CsvLayout;
	sort: CsvSort | undefined;
	titleOf: (column: number) => string;
	onMenu: (event: React.MouseEvent, column: PlacedColumn) => void;
	/** A press on a title. */
	onSort: (column: number) => void;
	/** Sets the width of a column, in pixels; nothing for the one that fits. */
	onWiden: (key: string, width: number | undefined) => void;
}

/**
 * The titles of a table, which stay in sight: a press sorts, a right click offers what is
 * done with a column, and the edge of each drags its width.
 *
 * @param props - csv head props
 *
 * @returns csv head
 */
export const CsvHead = ({
	factsOf,
	filters,
	hasRainbow,
	layout: { drawn, pinned },
	onMenu,
	onSort,
	onWiden,
	sort,
	titleOf,
}: CsvHeadProps) => {
	const texts = useAppTexts().viewers.csv;
	const pulled = useRef<{ from: number; width: number }>(undefined);
	const widen = (key: string, width: number) =>
		onWiden(key, Math.max(LEAST_WIDTH, Math.round(width)));

	const title = (column: PlacedColumn) => {
		const { index, key, width } = column;
		const isSorted = sort?.column === index;
		const name = titleOf(index);
		const facts = factsOf(index);
		const drag = {
			onLostPointerCapture: () => {
				pulled.current = undefined;
			},
			onPointerDown: (event: PointerEvent<HTMLElement>) => {
				if (event.button !== 0) return;

				event.currentTarget.setPointerCapture(event.pointerId);
				pulled.current = { from: event.clientX, width };
			},
			onPointerMove: (event: PointerEvent) => {
				if (!pulled.current || event.clientX === pulled.current.from)
					return;

				widen(
					key,
					pulled.current.width + event.clientX - pulled.current.from,
				);
			},
		};

		return (
			<span
				aria-colindex={index + 1}
				// not that of the edge too
				aria-label={name}
				aria-sort={
					isSorted
						? sort.isDescending
							? 'descending'
							: 'ascending'
						: 'none'
				}
				className={styles.title}
				// two columns may have one title
				key={index}
				role='columnheader'
				{...cellLook(column, facts, hasRainbow)}
			>
				<button
					onClick={() => onSort(index)}
					onContextMenu={(event) => onMenu(event, column)}
					title={name}
					type='button'
				>
					<span>{name}</span>
					{facts.isAmbiguous && facts.kind === 'date' && (
						<span
							aria-label={texts.ambiguous}
							className={styles.doubt}
							role='img'
							title={texts.ambiguous}
						>
							<Icon name='alert-triangle' size='xs' />
						</span>
					)}
					{index in filters && <Icon name='filter' size='xs' />}
					{isSorted && (
						<Icon
							name={sort.isDescending ? 'arrow-down' : 'arrow-up'}
							size='xs'
						/>
					)}
				</button>
				{/* a separator that takes the keyboard is a control: it sets a width */}
				{/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
				<span
					aria-label={texts.resize(name)}
					aria-orientation='vertical'
					aria-valuemin={LEAST_WIDTH}
					aria-valuenow={width}
					className={styles.edge}
					onDoubleClick={() => onWiden(key, undefined)}
					onKeyDown={(event) => {
						const step = {
							ArrowLeft: -KEY_STEP,
							ArrowRight: KEY_STEP,
						}[event.key];

						if (!step) return;

						event.preventDefault();
						widen(key, width + step);
					}}
					{...drag}
					role='separator'
					// eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
					tabIndex={0}
				/>
			</span>
		);
	};

	return (
		<div aria-rowindex={1} className={styles.head} role='row'>
			<span aria-hidden className={styles.number} />
			{pinned.map(title)}
			<span aria-hidden />
			{drawn.map(title)}
			<span aria-hidden />
		</div>
	);
};
