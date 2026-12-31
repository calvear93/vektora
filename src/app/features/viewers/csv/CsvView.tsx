import { Alert, Button, Input, toast } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import {
	type ClipboardEvent,
	type CSSProperties,
	type KeyboardEvent,
	type MouseEvent,
	type PointerEvent,
	useDeferredValue,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { flushSync } from 'react-dom';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { configOf } from '../../../store/config.store.ts';
import { showMenu } from '../../menus/menu.model.ts';
import { keepView, keptView } from '../kept-view.ts';
import syntax from '../syntax.module.css';
import { BarTools } from '../shell/BarTools.tsx';
import { ViewerNote } from '../shell/ViewerNote.tsx';
import { type CarriedOrder, useCsvEdits } from './csv-edits.hook.ts';
import { type CellRange, useCsvGrid } from './csv-grid.hook.ts';
import { type CsvScroll, ROW, useCsvLayout } from './csv-layout.hook.ts';
import { useCsvMenus } from './csv-menus.hook.tsx';
import { useCsvTable } from './csv-table.hook.ts';
import {
	arrangeLines,
	countValues,
	type CsvFilters,
	type CsvSort,
	nextSort,
	summarize,
} from './csv.arrange.ts';
import { blockOf, readBlock } from './csv.copy.ts';
import { createCsvHistory, type CsvHistory } from './csv.history.ts';
import { lineCount, valueAt } from './csv.source.ts';
import {
	type Conversion,
	ConvertDialog,
	FilterDialog,
	SummaryDialog,
} from './CsvDialogs.tsx';
import { CsvHead } from './CsvHead.tsx';
import { CsvLine } from './CsvLine.tsx';
import styles from './CsvView.module.css';

export interface CsvViewProps {
	/** The name of the table, for who cannot see it. */
	label: string;
	/** The file: how it is read is remembered. */
	path: string;
	/** What the file holds. */
	text: string;
	/** Whether the end of the file was not read. */
	isTruncated?: boolean;
	/**
	 * A name it is kept under (its pane and its file): the next one with that name
	 * starts sorted, searched and scrolled as this one was left.
	 */
	keepAs?: string;
	/** Writes the text again; without it, the table can only be read. */
	onChange?: (text: string) => void;
	/** Goes to a line of the text, from 1. */
	onShowLine?: (line: number) => void;
}

/** How a table was left. */
interface KeptCsv {
	filters: CsvFilters;
	history: CsvHistory;
	own: Record<string, number>;
	scroll: CsvScroll;
	search: string;
	sort: CsvSort | undefined;
}

type Asked =
	| { column: number; kind: 'filter' | 'summary' }
	| { conversion: Conversion; kind: 'convert' };

const NO_FILTERS: CsvFilters = {};

/** The line of a text a place is in, from 1. */
const lineAt = (text: string, place: number) =>
	text.slice(0, place).split(/\r\n|\r|\n/u).length;

/**
 * A CSV or a TSV as a table that is read and written as in a spreadsheet: the titles stay
 * in sight, a press on one sorts by it, and a search leaves the rows that match. What is
 * changed is written over its part of the file, and the rest stays letter by letter as it
 * was. Only what is in sight is drawn: a long file scrolls as a short one.
 *
 * @param props - csv view props
 *
 * @returns csv view
 */
export const CsvView = ({
	isTruncated = false,
	keepAs,
	label,
	onChange,
	onShowLine,
	path,
	text,
}: CsvViewProps) => {
	const texts = useAppTexts().viewers.csv;
	const hasRainbow =
		useAtomValue(configOf('editor'))?.editor.rainbowColumns ?? false;
	const scroller = useRef<HTMLDivElement>(null);
	const field = useRef<HTMLTextAreaElement>(null);
	const isPulling = useRef(false);
	const [kept] = useState(() => keptView<KeptCsv>(keepAs));
	const [history] = useState(() => kept?.history ?? createCsvHistory());
	const [search, setSearch] = useState(kept?.search ?? '');
	const [sort, setSort] = useState(kept?.sort);
	const [filters, setFilters] = useState(kept?.filters ?? NO_FILTERS);
	/** The columns whose width the person set, in pixels. */
	const [own, setOwn] = useState<Record<string, number>>(kept?.own ?? {});
	const [carried, setCarried] = useState<CarriedOrder | null>(null);
	const [dialog, setDialog] = useState<Asked | null>(null);
	// what is typed beside the table does not wait for it
	const later = useDeferredValue(text);
	// and what is written in it is there at once
	const read = carried?.text === text ? text : later;
	const sought = useDeferredValue(search);
	const table = useCsvTable(path, read, isTruncated);
	const { columns, factsOf, first, look, odd, source } = table;
	const asked = useMemo(
		() => ({ filters, search: sought, sort }),
		[filters, sort, sought],
	);
	const lines = useMemo(
		() =>
			carried?.text === read && carried.asked === asked
				? carried.lines
				: arrangeLines(source, first, asked, factsOf),
		[asked, carried, factsOf, first, read, source],
	);
	const all = Math.max(0, lineCount(source) - first);
	const isEmpty = columns.length === 0;
	const layout = useCsvLayout(scroller, {
		columns,
		digits: String(all).length,
		isEmpty,
		kept: kept?.scroll,
		own,
		rows: lines.length,
	});
	const isBroken = source.unclosed !== -1 && !isTruncated;
	const brokenLine = isBroken
		? lineAt(source.text, source.starts[source.lines[source.unclosed]])
		: 0;
	const canEdit = onChange !== undefined && !isTruncated && !isBroken;
	const { scroll } = layout;

	useEffect(() => {
		keepView(keepAs, {
			filters,
			history,
			own,
			scroll,
			search,
			sort,
		} satisfies KeptCsv);
	}, [filters, history, keepAs, own, scroll, search, sort]);

	const titleOf = (column: number) =>
		columns[column]?.title || texts.column(column + 1);

	const edits = useCsvEdits({
		asked,
		history,
		lines,
		onChange: canEdit ? onChange : undefined,
		table,
		text,
		onCarry: setCarried,
		onColumns: (moved) => {
			const place = sort && moved(sort.column);

			setSort(
				sort && place !== undefined
					? { ...sort, column: place }
					: undefined,
			);
			setFilters((now) =>
				Object.fromEntries(
					Object.entries(now).flatMap(([column, filter]) => {
						const next = moved(Number(column));

						return next === undefined ? [] : [[next, filter]];
					}),
				),
			);
		},
	});

	/** The lines and the columns of what is selected. */
	const chosenIn = ({ bottom, left, right, top }: CellRange) => ({
		columns: layout.columns.slice(left, right + 1),
		lines: lines.slice(top, bottom + 1),
	});
	const placesOf = (cells: { columns: ReadonlyArray<{ index: number }> }) =>
		cells.columns.map(({ index }) => index);

	const grid = useCsvGrid({
		canEdit,
		columns: layout.columns.length,
		page: layout.page,
		reveal: layout.reveal,
		rows: lines.length,
		onClear: (range) => {
			const cells = chosenIn(range);

			edits.clear(cells.lines, placesOf(cells));
		},
		onCommit: ({ col, row }, value) =>
			void edits.setCells([
				{
					column: layout.columns[col].index,
					line: lines[row],
					value,
				},
			]),
		onFill: (range) => {
			const cells = chosenIn(range);

			edits.fill(cells.lines, placesOf(cells));
		},
		onRedo: edits.redo,
		onUndo: edits.undo,
		valueOf: ({ col, row }) =>
			valueAt(source, lines[row], layout.columns[col].index),
	});
	const { draft, range, selection } = grid;

	const textOf = (cells: ReturnType<typeof chosenIn>) =>
		blockOf(
			cells.lines.map((line) =>
				cells.columns.map(({ index }) => valueAt(source, line, index)),
			),
		);

	const pasteText = (pasted: string) => {
		if (!range || !canEdit || pasted === '') return;

		const { left, right, top, bottom } = range;
		const written = edits.paste(readBlock(pasted), {
			columns: layout.columns.slice(left).map(({ index }) => index),
			lines: lines.slice(top),
			size: { columns: right - left + 1, rows: bottom - top + 1 },
			width: columns.length,
		});

		if (written.rows > 0)
			grid.setSelection({
				anchor: { col: left, row: top },
				focus: {
					col: left + written.columns - 1,
					row: top + written.rows - 1,
				},
			});
		if (written.left > 0)
			toast(texts.pasteLeft(written.left), { tone: 'warning' });
	};

	const menus = useCsvMenus({
		canEdit,
		columns: layout.columns,
		edits,
		filters,
		hasRainbow,
		lines,
		onConvert: (conversion) => setDialog({ conversion, kind: 'convert' }),
		onFilter: setFilters,
		onFilterAsked: (column) => setDialog({ column, kind: 'filter' }),
		onSort: setSort,
		onSummary: (column) => setDialog({ column, kind: 'summary' }),
		path,
		sort,
		table,
		titleOf,
	});

	// the keyboard is where the selection is: a letter goes straight into its cell, an
	// accent that waits for one too
	const at = selection && `${selection.anchor.row} ${selection.anchor.col}`;

	useLayoutEffect(() => {
		if (at !== null && scroller.current?.contains(document.activeElement))
			field.current?.focus({ preventScroll: true });
	}, [at]);

	if (isEmpty)
		return (
			<div className={styles.root}>
				<ViewerNote icon='table'>{texts.empty}</ViewerNote>
			</div>
		);

	const { rows: inSight } = layout;
	const drawn = lines.slice(inSight.first, inSight.first + inSight.count);

	const toTop = () => {
		scroller.current?.scrollTo({ top: 0 });
	};

	/** The cell a point of the window is over; the nearest one, past an edge. */
	const cellAt = ({
		clientX,
		clientY,
	}: {
		clientX: number;
		clientY: number;
	}) => {
		const box = scroller.current!.getBoundingClientRect();
		const x = clientX - box.left - layout.numberWidth;
		const { scrollLeft, scrollTop } = scroller.current!;
		// under the ones that stay at the left there is nothing
		const across = x < layout.pinnedWidth ? x : x + scrollLeft;
		const place = layout.columns.findIndex(
			({ left, width }) => across < left + width,
		);

		return {
			col: place === -1 ? layout.columns.length - 1 : place,
			row: Math.floor((clientY - box.top + scrollTop) / ROW) - 1,
		};
	};

	const press = (event: PointerEvent<HTMLDivElement>) => {
		const target = event.target as Element;

		if (event.button !== 0 || target === field.current) return;

		const isNumber = target.closest(`.${styles.number}`) !== null;
		const cell = target.closest('[data-place]');
		const row = target.closest<HTMLElement>('[data-row]');

		if (!row || !(cell || isNumber)) return;

		// before the keyboard goes there: that may scroll it
		const place = cellAt(event);

		// the keyboard goes to the cell, and no text is marked
		event.preventDefault();
		isPulling.current = !isNumber;
		scroller.current?.focus({ preventScroll: true });

		if (isNumber) {
			grid.setSelection({
				anchor: {
					col: 0,
					row:
						event.shiftKey && selection
							? selection.anchor.row
							: place.row,
				},
				focus: { col: layout.columns.length - 1, row: place.row },
			});

			return;
		}

		// it is not brought into sight: a second press would fall on another one
		grid.setSelection({
			anchor: event.shiftKey && selection ? selection.anchor : place,
			focus: place,
		});
		field.current?.focus({ preventScroll: true });
		event.currentTarget.setPointerCapture(event.pointerId);
	};

	const onKeyDown = (event: KeyboardEvent) => {
		const isCtrl = event.ctrlKey || event.metaKey;
		const letter = event.key.toLowerCase();

		if (event.target !== field.current) {
			// a title that was changed has the keyboard: what was done is taken back too
			if (!canEdit || !isCtrl || (letter !== 'z' && letter !== 'y'))
				return;

			event.preventDefault();
			if (letter === 'y' || event.shiftKey) edits.redo();
			else edits.undo();

			return;
		}

		if (event.key === 'Escape' && !draft) {
			event.preventDefault();
			event.stopPropagation();
			// the arrows scroll the table then
			flushSync(() => grid.setSelection(null));
			isPulling.current = true;
			scroller.current?.focus({ preventScroll: true });
			isPulling.current = false;

			return;
		}

		grid.onKeyDown(event);
	};

	const pull = (event: PointerEvent) => {
		if (isPulling.current) grid.select(cellAt(event), true);
	};

	const openCells = (event: MouseEvent) => {
		const target = event.target as Element;

		if (draft || !target.closest('[data-row]')) return;

		// not the one of the pane
		event.stopPropagation();

		const cell = cellAt(event);
		const isIn =
			range &&
			cell.row >= range.top &&
			cell.row <= range.bottom &&
			(cell.col >= range.left || target.matches(`.${styles.number}`)) &&
			cell.col <= range.right;
		const from = isIn
			? range
			: {
					bottom: cell.row,
					left: cell.col,
					right: cell.col,
					top: cell.row,
				};

		if (!isIn) grid.setSelection({ anchor: cell, focus: cell });

		const cells = chosenIn(from);

		if (cells.lines.length === 0) return;

		const copy = () => navigator.clipboard.writeText(textOf(cells));

		showMenu(
			event,
			menus.cellMenu({
				...cells,
				onCopy: () => void copy(),
				onCut: () =>
					void copy().then(() =>
						edits.clear(cells.lines, placesOf(cells)),
					),
				onPaste: () =>
					void navigator.clipboard.readText().then(pasteText, () => {
						toast(texts.cannotPaste, { tone: 'warning' });
					}),
			}),
			{ label },
		);
	};

	const onClipboard = (event: ClipboardEvent, isCut: boolean) => {
		// what is being written has its own text to copy
		if (draft) return;

		if (!range) return;

		const cells = chosenIn(range);

		event.preventDefault();
		event.clipboardData.setData('text/plain', textOf(cells));
		if (isCut && canEdit) edits.clear(cells.lines, placesOf(cells));
	};

	/** Goes to the next row with other fields than the titles, from the selected one on. */
	const goToOdd = () => {
		const irregular = new Set(odd.lines);
		const from = selection ? selection.anchor.row + 1 : 0;
		const next = [
			...lines
				.slice(from)
				.keys()
				.map((index) => index + from),
			...lines.slice(0, from).keys(),
		].find((row) => irregular.has(lines[row]));

		if (next === undefined) {
			setFilters(NO_FILTERS);
			setSearch('');
		} else {
			scroller.current?.focus({ preventScroll: true });
			grid.select({ col: 0, row: next });
		}
	};

	const active = selection?.anchor;
	const activeColumn = active && layout.columns[active.col];
	const activeLeft = layout.numberWidth + (activeColumn?.left ?? 0);
	const filterCount = Object.keys(filters).length;

	return (
		<div className={`${styles.root} ${syntax.syntax}`}>
			<BarTools>
				{odd.lines.length > 0 && !isBroken && (
					<Button
						className={styles.odd}
						icon='alert-triangle'
						onClick={goToOdd}
						size='sm'
						title={texts.oddCount(odd.lines.length)}
						variant='ghost'
					>
						{String(odd.lines.length)}
					</Button>
				)}
				<span aria-live='polite' className={styles.count}>
					{texts.count(lines.length, all, columns.length)}
				</span>
				{filterCount > 0 && (
					<Button
						icon='filter'
						onClick={() => setFilters(NO_FILTERS)}
						size='sm'
						title={texts.clearFilters}
						variant='ghost'
					>
						{texts.filters(filterCount)}
					</Button>
				)}
				<Button
					aria-haspopup='menu'
					aria-label={`${texts.separator}: ${menus.separatorName}`}
					onClick={(event) =>
						showMenu(event.currentTarget, menus.separatorMenu(), {
							label: texts.separator,
						})
					}
					size='sm'
					title={texts.separator}
					variant='ghost'
				>
					{menus.separatorName}
				</Button>
				<Button
					aria-haspopup='menu'
					icon='sliders-horizontal'
					iconOnly
					onClick={(event) =>
						showMenu(event.currentTarget, menus.optionsMenu(), {
							label: texts.options,
						})
					}
					size='sm'
					title={texts.options}
					variant='ghost'
				>
					{texts.options}
				</Button>
				<Input
					aria-label={texts.search}
					className={styles.search}
					onChange={(event) => {
						setSearch(event.target.value);
						toTop();
					}}
					placeholder={texts.search}
					size='sm'
					type='search'
					value={search}
				/>
			</BarTools>
			{isBroken && (
				<Alert className={styles.broken} tone='warning'>
					{texts.unclosed(brokenLine)}{' '}
					{onShowLine && (
						<Button
							onClick={() => onShowLine(brokenLine)}
							size='sm'
							variant='link'
						>
							{texts.goToSource}
						</Button>
					)}
				</Alert>
			)}
			{/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the grid inside is what answers */}
			<div
				className={styles.scroller}
				onContextMenu={openCells}
				onCopy={(event) => onClipboard(event, false)}
				onCut={(event) => onClipboard(event, true)}
				onDoubleClick={({ clientX, clientY }) => {
					// what took the pointer is what is told, and not the cell
					const pressed = document
						.elementFromPoint(clientX, clientY)
						?.closest('[data-place]');

					if (active && pressed && !draft) grid.write(active);
				}}
				onFocus={({ target }) => {
					if (target !== scroller.current || isPulling.current)
						return;
					// after a menu, the keys are of the cell again
					if (selection)
						field.current?.focus({ preventScroll: true });
					// with the keyboard: there is a cell to start from
					else if (target.matches(':focus-visible'))
						grid.select({ col: 0, row: 0 });
				}}
				onKeyDown={onKeyDown}
				onLostPointerCapture={() => {
					isPulling.current = false;
				}}
				onPaste={(event) => {
					if (draft || !range) return;

					event.preventDefault();
					pasteText(event.clipboardData.getData('text/plain'));
				}}
				onPointerDown={press}
				onPointerMove={pull}
				onScroll={(event) => layout.onScroll(event.currentTarget)}
				ref={scroller}
				// eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the arrows scroll it
				tabIndex={selection ? -1 : 0}
			>
				<span aria-hidden className={styles.ruler} data-ruler=''>
					0000000000
				</span>
				<div
					aria-colcount={columns.length}
					aria-label={label}
					aria-multiselectable
					aria-readonly={!canEdit}
					aria-rowcount={lines.length + 1}
					className={styles.table}
					role='grid'
					style={
						{
							'--columns': `var(--number) ${layout.template}`,
							'--number': `${layout.numberWidth}px`,
							'--row': `${ROW}px`,
							blockSize: (lines.length + 1) * ROW,
							inlineSize: layout.numberWidth + layout.width,
						} as CSSProperties
					}
				>
					<CsvHead
						factsOf={factsOf}
						filters={filters}
						hasRainbow={hasRainbow}
						layout={layout}
						onMenu={(event, column) => {
							event.stopPropagation();
							showMenu(event, menus.titleMenu(column), {
								label: titleOf(column.index),
							});
						}}
						onSort={(column) => {
							setSort(nextSort(sort, column));
							toTop();
						}}
						onWiden={(key, width) =>
							setOwn(({ [key]: _, ...others }) =>
								width === undefined
									? others
									: { ...others, [key]: width },
							)
						}
						sort={sort}
						titleOf={titleOf}
					/>
					{drawn.map((line, index) => {
						const row = inSight.first + index;
						const isIn =
							range && row >= range.top && row <= range.bottom;

						return (
							<CsvLine
								at={row}
								drawn={layout.drawn}
								factsOf={factsOf}
								from={isIn ? range.left : -1}
								hasRainbow={hasRainbow}
								key={line}
								line={line}
								number={line - first + 1}
								oddLabel={texts.oddRow}
								pinned={layout.pinned}
								source={source}
								to={isIn ? range.right : -1}
								width={odd.width}
							/>
						);
					})}
					{active && activeColumn && (
						<div
							className={styles.over}
							data-pinned={
								activeColumn.look.isPinned || undefined
							}
							data-writing={draft ? '' : undefined}
							style={{ insetBlockStart: (active.row + 1) * ROW }}
						>
							<textarea
								aria-label={texts.cell(
									titleOf(activeColumn.index),
									lines[active.row] - first + 1,
									valueAt(
										source,
										lines[active.row],
										activeColumn.index,
									),
								)}
								className={styles.field}
								data-pinned={
									activeColumn.look.isPinned || undefined
								}
								onBlur={() => grid.commit()}
								onChange={({ target }) =>
									grid.setDraft({
										...active,
										isFresh: draft?.isFresh ?? true,
										value: target.value,
									})
								}
								readOnly={!canEdit}
								ref={field}
								rows={1}
								spellCheck={false}
								style={{
									inlineSize: draft
										? undefined
										: activeColumn.width,
									insetInlineStart: activeLeft,
									marginInlineStart: activeLeft,
									minInlineSize: activeColumn.width,
								}}
								value={draft?.value ?? ''}
							/>
						</div>
					)}
				</div>
				{lines.length === 0 && (
					<ViewerNote icon='search'>{texts.noMatches}</ViewerNote>
				)}
			</div>
			{dialog?.kind === 'filter' && (
				<FilterDialog
					filter={filters[dialog.column]}
					onApply={(filter) => {
						setFilters(({ [dialog.column]: _, ...others }) =>
							filter
								? { ...others, [dialog.column]: filter }
								: others,
						);
						toTop();
					}}
					onClose={() => setDialog(null)}
					title={texts.filterTitle(titleOf(dialog.column))}
					values={countValues(
						source,
						Array.from(
							{ length: all },
							(_, index) => first + index,
						),
						dialog.column,
					)}
				/>
			)}
			{dialog?.kind === 'summary' && (
				<SummaryDialog
					onClose={() => setDialog(null)}
					summary={summarize(
						source,
						lines,
						dialog.column,
						factsOf(dialog.column),
					)}
					title={texts.summaryTitle(titleOf(dialog.column))}
				/>
			)}
			{dialog?.kind === 'convert' && (
				<ConvertDialog
					conversion={dialog.conversion}
					onClose={() => setDialog(null)}
				/>
			)}
		</div>
	);
};
