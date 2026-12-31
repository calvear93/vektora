import { toast } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import {
	type CSSProperties,
	type KeyboardEvent,
	type MouseEvent,
	type PointerEvent,
	type Ref,
	useDeferredValue,
	useId,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	type DbCell,
	type DbColumn,
	type DbEngine,
} from '../../../ipc/ipc.model.ts';
import { configOf } from '../../../store/config.store.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../../menus/menu.model.ts';
import {
	type CopyAs,
	countCut,
	dayFirst,
	type GridSort,
	nextSort,
	placesShown,
	textOf,
	widthsOf,
	written,
} from '../cells.model.ts';
import { type ResultSet } from '../run.model.ts';
import { CellEditor, type EditStep } from '../edit/CellEditor.tsx';
import {
	canEditCell,
	copyOfRow,
	type Editable,
	NO_EDITS,
	readCell,
	revertRow,
	type RowEdits,
	setCell,
	toggleRemoved,
	withEdits,
} from '../edit/edit.model.ts';
import {
	type ColumnsLayout,
	isPlain,
	moveColumn,
	toggleColumn,
	togglePin,
} from './columns.model.ts';
import { ColumnMark, RowReader } from './RowReader.tsx';
import { conditionFor, type LinkTarget, type Source } from './source.model.ts';
import styles from './ResultGrid.module.css';

/** The height of a row, in pixels: only those in sight are drawn. */
const ROW = 28;

/** How many rows are drawn past each edge, so that a scroll never shows a gap. */
const SPARE = 10;

const USUAL_HEIGHT = 320;

/** The icon of each form the cells can be copied in. */
const COPY_ICONS = {
	csv: MENU_ICONS.asCsv,
	insert: MENU_ICONS.asSql,
	json: MENU_ICONS.asJson,
} as const;
const LEAST_WIDTH = 48;

/** A place in the grid: the row by its order on show, and the column. */
interface Place {
	column: number;
	row: number;
}

interface Range {
	/** Where it was begun, and where it is now. */
	from: Place;
	to: Place;
}

/** How far a title is pulled before it is moved and not pressed, in pixels. */
const PULL = 6;

/** What can be asked of a grid from out of it. */
export interface ResultGridHandle {
	/** Adds a row at the end, and begins with its first value. */
	add: () => void;
	/** Goes to a row, by its place in the result. */
	goTo: (place: number) => void;
}

/** What makes the rows of a grid ones that can be changed. */
export interface GridEditing {
	editable: Editable;
	edits: RowEdits;
	/** Whether they are being saved: nothing is changed meanwhile. */
	isBusy: boolean;
	onEdits: (edits: RowEdits) => void;
}

export interface ResultGridProps {
	/** What changes its rows, or why they cannot be. */
	editing: GridEditing | string;
	handle?: Ref<ResultGridHandle>;
	/** Which columns are seen, and in which order. */
	layout: ColumnsLayout;
	/** How many rows come before these ones. */
	offset?: number;
	/** What the server gave them in the order of, when it is who sorts them. */
	serverSort?: { sort: GridSort | undefined };
	/** How wide the person made each column, by its place in the result. */
	widths: Readonly<Record<number, number>>;
	onLayout: (layout: ColumnsLayout) => void;
	/** Asks the server for another order; the rows here are only a page of them. */
	onSort?: (sort: GridSort | undefined) => void;
	onWidths: (widths: Readonly<Record<number, number>>) => void;
	/** The engine it came from, for the statements that would insert it. */
	engine?: DbEngine;
	/** Puts a name in the quotes of its engine. */
	quote: (name: string) => string;
	result: ResultSet;
	/** What is looked for in its rows. */
	search: string;
	/** Whether there may be more rows than the ones that were brought. */
	isPartial?: boolean;
	/** Whether the value of the current cell is beside the rows. */
	isReading: boolean;
	/** The only table the rows are of, when it is known. */
	source?: Source;
	/** The table it is of, for the statements that would insert it. */
	table?: string;
	/** Asks the database for the rows with a value, where it can be asked. */
	onFilter?: (condition: string) => void;
	/** Goes to the row that a value points at. */
	onFollow: (target: LinkTarget, condition: string) => void;
	onReading: (isReading: boolean) => void;
}

const edges = ({ from, to }: Range) => ({
	bottom: Math.max(from.row, to.row),
	left: Math.min(from.column, to.column),
	right: Math.max(from.column, to.column),
	top: Math.min(from.row, to.row),
});

/**
 * The rows a statement gave, as a sheet: a press on a title sorts, the arrows move
 * through the cells, Shift or the pointer takes several, and Ctrl+C copies them. Only
 * the rows in sight are drawn.
 *
 * @param props - result grid props
 *
 * @returns result grid
 */
export const ResultGrid = ({
	editing: asked,
	handle,
	isPartial = false,
	isReading,
	layout,
	offset = 0,
	onLayout,
	onSort,
	onWidths,
	serverSort,
	widths: own,
	onFilter,
	onFollow,
	onReading,
	engine,
	quote,
	result: given,
	search,
	source: givenSource,
	table,
}: ResultGridProps) => {
	const { grid: texts, rowEdit: editTexts } = useAppTexts().data;
	const editing = typeof asked === 'string' ? undefined : asked;
	const whyNot = typeof asked === 'string' ? asked : undefined;
	const edits = editing?.edits ?? NO_EDITS;
	const id = useId();
	const scroller = useRef<HTMLDivElement>(null);
	const pulled = useRef<{ from: number; width: number }>(undefined);
	/** The title that is held, and whether it was moved before it was let go. */
	const grabbed = useRef<{ from: number; x: number }>(undefined);
	const moved = useRef(false);
	const [drop, setDrop] = useState<{ from: number; to: number }>();
	const { dates, nullText } = useAtomValue(configOf('data'))?.data ?? {};
	const { order, pinned } = layout;
	// what is drawn, copied and read is of the columns on show, in their order
	const result = useMemo(
		() =>
			isPlain(layout, given.columns.length)
				? given
				: {
						...given,
						columns: order.map((column) => given.columns[column]!),
						rows: given.rows.map((row) =>
							order.map((column) => row[column]!),
						),
					},
		[given, layout, order],
	);
	const source = givenSource && {
		...givenSource,
		columns: order.map((column) => givenSource.columns[column]),
	};
	// by its place in the result: it goes with its column when that is moved
	const [ownSort, setOwnSort] = useState<GridSort>();
	const sorted = serverSort ? serverSort.sort : ownSort;
	const shownAt = sorted ? order.indexOf(sorted.column) : -1;
	const sort =
		sorted && shownAt !== -1 ? { ...sorted, column: shownAt } : undefined;
	const localSort = serverSort ? undefined : sort;
	const sortBy = (next: GridSort | undefined) => {
		const given = next && { ...next, column: order[next.column]! };

		if (onSort) onSort(given);
		else setOwnSort(given);
	};
	const [top, setTop] = useState(0);
	const [height, setHeight] = useState(USUAL_HEIGHT);
	const [range, setRange] = useState<Range>({
		from: { column: 0, row: 0 },
		to: { column: 0, row: 0 },
	});
	const { columns } = result;
	/** The rows of the result with what was changed of them, and the new ones after. */
	const whole = useMemo(
		() => withEdits(given.rows, edits, given.columns.length),
		[edits, given],
	);
	const rows = useMemo(
		() =>
			whole === given.rows
				? result.rows
				: whole.map((row) => order.map((column) => row[column])),
		[given, order, result, whole],
	) as DbCell[][];
	const sought = useDeferredValue(search);
	const found = useMemo(
		() => placesShown(result.rows, columns, sought, localSort),
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[
			columns,
			result.rows,
			localSort?.column,
			localSort?.isDescending,
			sought,
		],
	);
	// by what they had: a row does not go away from under who changes it
	const places = useMemo(
		() => [
			...found,
			...edits.added.map((_, index) => given.rows.length + index),
		],
		[edits.added, found, given],
	);
	/** The cell that is written over, by its place on show. */
	const [writing, setWriting] = useState<Place>();
	// by the first rows: a page that arrives later does not move the columns
	const measured = result.rows.length > 0;
	const widths = useMemo(
		() => widthsOf(columns, result.rows),
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[columns, measured],
	);

	useLayoutEffect(() => {
		const element = scroller.current;

		if (!element) return;

		const observer = new ResizeObserver(() =>
			setHeight(element.clientHeight || USUAL_HEIGHT),
		);

		observer.observe(element);

		return () => observer.disconnect();
	}, []);

	const last = { column: columns.length - 1, row: places.length - 1 };
	const inside = ({ column, row }: Place): Place => ({
		column: Math.min(Math.max(column, 0), Math.max(last.column, 0)),
		row: Math.min(Math.max(row, 0), Math.max(last.row, 0)),
	});
	const at = inside(range.to);
	const box = edges({ from: inside(range.from), to: at });
	const firstDrawn = Math.max(
		0,
		Math.min(
			Math.floor(top / ROW),
			Math.max(0, places.length - Math.ceil(height / ROW)),
		) - SPARE,
	);
	const drawn = places.slice(
		firstDrawn,
		firstDrawn + Math.ceil(height / ROW) + 2 * SPARE,
	);
	const isMarked = (column: number) => {
		const of = source?.columns[column];

		return of !== undefined && (of.isKey || of.target !== undefined);
	};
	const digits = String(offset + rows.length).length + (editing ? 1 : 0);
	const numberWidth = `calc(${digits}ch + 2 * var(--ui-space-10) + 4px)`;
	const wide = widths.map((width, column) => {
		const mine = own[order[column]!];

		return mine
			? `${mine}px`
			: `calc(${width + (isMarked(column) ? 2 : 0)}ch + 2 * var(--ui-space-10) + 4px)`;
	});
	/** Where a column that stays is held. */
	const heldAt = (column: number): CSSProperties | undefined =>
		column < pinned
			? {
					insetInlineStart: `calc(${[numberWidth, ...wide.slice(0, column)].join(' + ')})`,
				}
			: undefined;
	const shownText = (cell: DbCell | undefined, kind: DbColumn['kind']) =>
		// one line, and no more than a cell shows
		(kind === 'date' && dates === 'dayFirst'
			? dayFirst(textOf(cell))
			: textOf(cell)
		).slice(0, 300);
	/** The cell under a pointer, by what is written on it. */
	const placeUnder = (event: { target: EventTarget }): Place | undefined => {
		const { column, row } =
			(event.target as Element).closest<HTMLElement>('[data-column]')
				?.dataset ?? {};

		return column === undefined || row === undefined
			? undefined
			: { column: Number(column), row: Number(row) };
	};
	/** Goes to the row a value points at; nothing where it points at none. */
	const followOf = (row: number, column: number) => {
		const target = source?.columns[column]?.target;
		const cell = rows[places[row]!]?.[column];

		if (!target || !engine || cell === null) return undefined;

		const condition = conditionFor(
			engine,
			target.column,
			columns[column]!.kind,
			cell,
		);

		return condition ? () => onFollow(target, condition) : undefined;
	};
	/** What asks for the rows with the value of the current cell. */
	const filterHere = () => {
		const column = columns[at.column];
		const condition =
			onFilter &&
			engine &&
			column &&
			conditionFor(
				engine,
				column.name,
				column.kind,
				rows[places[at.row]!]?.[at.column],
			);

		return condition ? () => onFilter(condition) : undefined;
	};
	/** What a title says when it is pointed at: its type, and what it points at. */
	const titleOf = (column: number) => {
		const { name, type } = columns[column]!;
		const target = source?.columns[column]?.target;
		const typed = type ? `${name}: ${type}` : name;

		return target ? `${typed} → ${target.table}.${target.column}` : typed;
	};
	const cellId = ({ column, row }: Place) => `${id}-${row}-${column}`;

	/** Moves to a cell and brings it in sight, from under the titles and the numbers. */
	const goTo = (place: Place, isMore: boolean) => {
		const to = inside(place);
		const element = scroller.current;

		setRange(isMore ? { from: inside(range.from), to } : { from: to, to });
		if (!element) return;

		const above = to.row * ROW;

		if (above < element.scrollTop) element.scrollTop = above;
		else if (above + 2 * ROW > element.scrollTop + element.clientHeight)
			element.scrollTop = above + 2 * ROW - element.clientHeight;

		requestAnimationFrame(() => {
			const cell = document.getElementById(cellId(to));
			const number = element.querySelector<HTMLElement>('[data-number]');

			if (!cell) return;

			// one that stays is in sight already
			if (to.column < pinned) return;

			const held = [
				...element.querySelectorAll<HTMLElement>(
					'[role="columnheader"][data-pinned]',
				),
			].reduce((sum, { offsetWidth }) => sum + offsetWidth, 0);
			const start = cell.offsetLeft - (number?.offsetWidth ?? 0) - held;

			if (start < element.scrollLeft) element.scrollLeft = start;
			else if (
				cell.offsetLeft + cell.offsetWidth >
				element.scrollLeft + element.clientWidth
			)
				element.scrollLeft = Math.min(
					start,
					cell.offsetLeft + cell.offsetWidth - element.clientWidth,
				);
		});
	};

	/** Whether a cell can be written over: not one of a row that goes away. */
	const canWrite = ({ column, row }: Place) => {
		const place = places[row];

		return (
			editing !== undefined &&
			!editing.isBusy &&
			place !== undefined &&
			!edits.removed.includes(place) &&
			canEditCell(
				editing.editable,
				columns[column]!,
				order[column]!,
				rows[place]?.[column],
			)
		);
	};
	/** Begins to write over a cell; says why not where it cannot be. */
	const write = (place: Place) => {
		if (canWrite(place)) {
			goTo(place, false);
			setWriting(place);
		} else
			toast(
				whyNot ??
					(editing?.isBusy ? editTexts.saving : editTexts.notThisCell),
				{ tone: 'info' },
			);
	};
	const change = (row: number, column: number, value: DbCell) =>
		editing?.onEdits(
			setCell(
				edits,
				given.rows,
				{ column: order[column]!, row: places[row]! },
				value,
			),
		);
	const endWriting = () => {
		setWriting(undefined);
		scroller.current?.focus({ preventScroll: true });
	};
	/** Takes what was written in a cell, and goes on to the next; says what is wrong with it. */
	const take = (place: Place, text: string, step: EditStep) => {
		const { column, row } = place;
		const { kind } = columns[column]!;
		const before = rows[places[row]!]?.[column];
		const value = readCell(text, kind);

		if (value === undefined)
			return kind === 'bool' ? editTexts.notBool : editTexts.notNumber;
		// nothing was written where there was nothing: it is not an empty text
		if (text !== textOf(before)) change(row, column, value);
		if (step === 'stay') {
			setWriting(undefined);

			return undefined;
		}

		endWriting();

		const by = { down: [1, 0], left: [0, -1], right: [0, 1] }[step];

		goTo({ column: column + by[1]!, row: row + by[0]! }, false);

		return undefined;
	};
	/** Adds a row, and brings it in sight. */
	const add = (values: RowEdits['added'][number] = {}) => {
		if (!editing || editing.isBusy) return;

		const first = Math.max(
			0,
			order.findIndex((column) => editing.editable.columns[column]),
		);
		const place = { column: first, row: places.length };

		editing.onEdits({ ...edits, added: [...edits.added, values] });
		// it is drawn by then
		requestAnimationFrame(() => {
			const element = scroller.current;

			if (element) element.scrollTop = element.scrollHeight;
			setRange({ from: place, to: place });
			if (Object.keys(values).length === 0) setWriting(place);
			else element?.focus();
		});
	};

	useImperativeHandle(handle, () => ({
		add: () => add(),
		goTo: (place) => {
			const row = places.indexOf(place);

			if (row === -1) return;

			goTo({ column: at.column, row }, false);
			scroller.current?.focus({ preventScroll: true });
		},
	}));

	/** What can be done with the row and the value of a cell. */
	const editItems = ({ column, row }: Place): MenuItem[] => {
		if (!editing)
			return [
				{
					id: 'edit',
					disabled: true,
					icon: MENU_ICONS.edit,
					label: editTexts.cannot(whyNot!),
					onSelect: () => undefined,
				},
			];

		const place = places[row]!;
		const count = given.rows.length;
		const isNew = place >= count;
		const isGone = edits.removed.includes(place);
		const { isBusy } = editing;

		return [
			{
				id: 'edit',
				disabled: !canWrite({ column, row }),
				icon: MENU_ICONS.edit,
				label: editTexts.edit,
				hint: 'F2',
				onSelect: () => write({ column, row }),
			},
			{
				id: 'null',
				disabled:
					!canWrite({ column, row }) || rows[place]![column] === null,
				icon: MENU_ICONS.clear,
				label: editTexts.toNull,
				onSelect: () => change(row, column, null),
			},
			{
				id: 'add',
				disabled: isBusy,
				icon: MENU_ICONS.add,
				label: editTexts.add,
				onSelect: () => add(),
			},
			{
				id: 'duplicate',
				disabled: isBusy,
				icon: MENU_ICONS.duplicate,
				label: editTexts.duplicate,
				onSelect: () => {
					const values = copyOfRow(editing.editable, whole[place]!);

					if (values) add(values);
					else toast(editTexts.notWhole, { tone: 'warning' });
				},
			},
			...(!isNew && (isGone || edits.changed[place])
				? ([
						{
							id: 'revert',
							disabled: isBusy,
							icon: MENU_ICONS.revert,
							label: editTexts.revert,
							onSelect: () =>
								editing.onEdits(revertRow(edits, count, place)),
						},
					] satisfies MenuItem[])
				: []),
			...(isGone
				? []
				: ([
						{
							id: 'remove',
							disabled: isBusy,
							icon: MENU_ICONS.remove,
							label: isNew ? editTexts.dropNew : editTexts.remove,
							onSelect: () =>
								editing.onEdits(
									toggleRemoved(edits, count, place),
								),
						},
					] satisfies MenuItem[])),
		];
	};

	const copy = async (as: CopyAs, isAll = false) => {
		const part = isAll
			? { bottom: last.row, left: 0, right: last.column, top: 0 }
			: box;
		const taken = places
			.slice(part.top, part.bottom + 1)
			.map((place) => rows[place]!.slice(part.left, part.right + 1));
		const text = written(
			as,
			columns.slice(part.left, part.right + 1),
			taken,
			table,
			quote,
			engine,
		);
		const cut = countCut(taken);

		await navigator.clipboard.writeText(text);
		// what is not whole is said: it would be pasted as if it were
		if (cut > 0) toast(texts.copiedCut(cut), { tone: 'warning' });
		else
			toast(texts.copiedRows(part.bottom - part.top + 1), {
				tone: 'success',
			});
	};

	/** The title under a pointer, by its place among the columns on show. */
	const titleUnder = ({ clientX, clientY }: PointerEvent) => {
		const { title } =
			document
				.elementsFromPoint(clientX, clientY)
				.find((one) => one instanceof HTMLElement && one.dataset.title)
				?.closest<HTMLElement>('[data-title]')?.dataset ?? {};

		return title === undefined ? undefined : Number(title);
	};
	/** What can be done with a column. */
	const columnItems = (column: number): MenuItem[] => [
		...([false, true] as const).map((isDescending): MenuItem => ({
			id: isDescending ? 'down' : 'up',
			icon: MENU_ICONS.sortKeys,
			checked:
				sort?.column === column && sort.isDescending === isDescending,
			label: isDescending ? texts.sortDown : texts.sortUp,
			onSelect: () => sortBy({ column, isDescending }),
		})),
		{ type: 'separator' },
		{
			id: 'pin',
			icon: MENU_ICONS.pin,
			label: column < pinned ? texts.unpin : texts.pin,
			onSelect: () => onLayout(togglePin(layout, column)),
		},
		{
			id: 'left',
			disabled: column === 0,
			icon: MENU_ICONS.moveLeft,
			label: texts.moveLeft,
			onSelect: () => onLayout(moveColumn(layout, column, column - 1)),
		},
		{
			id: 'right',
			disabled: column === last.column,
			icon: MENU_ICONS.moveRight,
			label: texts.moveRight,
			onSelect: () => onLayout(moveColumn(layout, column, column + 1)),
		},
		{
			id: 'hide',
			disabled: order.length === 1,
			icon: MENU_ICONS.hide,
			label: texts.hideColumn,
			onSelect: () => onLayout(toggleColumn(layout, order[column]!)),
		},
	];
	const openMenu = (event: MouseEvent<HTMLDivElement>) => {
		const title = (event.target as Element).closest<HTMLElement>(
			'[data-title]',
		)?.dataset.title;

		if (title !== undefined) {
			event.stopPropagation();
			showMenu(event, columnItems(Number(title)), {
				label: columns[Number(title)]!.name,
			});

			return;
		}

		const place = placeUnder(event);

		if (!place) return;

		// and not the one of the pane
		event.stopPropagation();

		const follow = followOf(place.row, place.column);
		const filter = filterHere();
		const target = source?.columns[place.column]?.target;

		showMenu(
			event,
			[
				{
					id: 'read',
					icon: MENU_ICONS.read,
					label: texts.read,
					onSelect: () => onReading(true),
				},
				...(follow && target
					? ([
							{
								id: 'follow',
								icon: MENU_ICONS.goTo,
								label: texts.follow(target.table),
								onSelect: follow,
							},
						] satisfies MenuItem[])
					: []),
				...(filter
					? ([
							{
								id: 'filter',
								icon: MENU_ICONS.filter,
								label: texts.filterBy,
								onSelect: filter,
							},
						] satisfies MenuItem[])
					: []),
				{
					icon: MENU_ICONS.openBeside,
					label: texts.columnMenu(columns[place.column]!.name),
					type: 'submenu',
					items: columnItems(place.column),
				},
				{ type: 'separator' },
				...editItems(place),
				{ type: 'separator' },
				{
					id: 'tsv',
					icon: MENU_ICONS.copy,
					label: texts.copy,
					onSelect: () => void copy('tsv'),
				},
				{
					icon: MENU_ICONS.copy,
					label: texts.copyAsTitle,
					type: 'submenu',
					items: (['csv', 'json', 'insert'] as const).map(
						(as): MenuItem => ({
							id: as,
							icon: COPY_ICONS[as],
							label: texts.copyAsNames[as],
							onSelect: () => void copy(as),
						}),
					),
				},
			],
			{ label: texts.table },
		);
	};
	const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const isMod = event.ctrlKey || event.metaKey;
		const page = Math.max(1, Math.floor(height / ROW) - 2);
		const steps: Partial<Record<string, Place>> = {
			ArrowDown: { ...at, row: isMod ? last.row : at.row + 1 },
			ArrowLeft: { ...at, column: isMod ? 0 : at.column - 1 },
			ArrowRight: { ...at, column: isMod ? last.column : at.column + 1 },
			ArrowUp: { ...at, row: isMod ? 0 : at.row - 1 },
			End: { column: last.column, row: isMod ? last.row : at.row },
			Home: { column: 0, row: isMod ? 0 : at.row },
			PageDown: { ...at, row: at.row + page },
			PageUp: { ...at, row: at.row - page },
		};
		const step = steps[event.key];

		if (step) {
			event.preventDefault();
			goTo(step, event.shiftKey);
		} else if (isMod && event.key.toLowerCase() === 'a') {
			event.preventDefault();
			setRange({ from: { column: 0, row: 0 }, to: last });
		} else if (isMod && event.key.toLowerCase() === 'c') {
			event.preventDefault();
			void copy('tsv');
		} else if (event.key === 'F2') {
			event.preventDefault();
			if (places.length > 0) write(at);
		} else if (event.key === 'Enter' && places.length > 0 && canWrite(at)) {
			event.preventDefault();
			write(at);
		} else if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			onReading(!isReading);
		} else if (event.key === 'Escape' && isReading) {
			event.preventDefault();
			onReading(false);
		}
	};

	const press = (event: PointerEvent<HTMLDivElement>) => {
		const number = (event.target as Element).closest<HTMLElement>(
			'[data-number][data-row]',
		);
		const place = placeUnder(event);

		if (number) {
			const row = Number(number.dataset.row);

			setRange({
				from: {
					column: 0,
					row: event.shiftKey ? range.from.row : row,
				},
				to: { column: last.column, row },
			});
		} else if (place) {
			const follow =
				event.button === 0 && (event.ctrlKey || event.metaKey)
					? followOf(place.row, place.column)
					: undefined;

			if (follow) {
				event.preventDefault();

				return follow();
			}

			// a menu is for the ones that are taken already
			const isTaken =
				place.row >= box.top &&
				place.row <= box.bottom &&
				place.column >= box.left &&
				place.column <= box.right;

			if (event.button === 2 && isTaken) return;

			setRange(
				event.shiftKey
					? { from: range.from, to: place }
					: { from: place, to: place },
			);
		}
	};

	return (
		<div className={styles.root}>
			<div
				aria-activedescendant={
					places.length > 0 ? cellId(at) : undefined
				}
				aria-colcount={columns.length}
				aria-label={texts.table}
				aria-multiselectable
				aria-rowcount={places.length + 1}
				className={styles.scroller}
				onContextMenu={openMenu}
				onDoubleClick={(event) => {
					const place = placeUnder(event);

					if (!place) return;
					if (canWrite(place)) write(place);
					else onReading(true);
				}}
				onKeyDown={handleKeyDown}
				onPointerDown={press}
				onPointerMove={(event) => {
					const place = placeUnder(event);

					// with the button held, it goes on taking
					if (event.buttons === 1 && !pulled.current && place)
						setRange((now) => ({ from: now.from, to: place }));
				}}
				onScroll={({ currentTarget }) => {
					const now = currentTarget.scrollTop;

					setTop(now);
					// one that is no longer drawn would lose what was written in it
					if (
						writing &&
						Math.abs(writing.row - Math.floor(now / ROW)) >
							Math.ceil(height / ROW) + SPARE / 2
					)
						scroller.current?.focus({ preventScroll: true });
				}}
				ref={scroller}
				role='grid'
				tabIndex={0}
			>
				<div
					className={styles.table}
					role='presentation'
					style={
						{
							'--columns': `${numberWidth} ${wide.join(' ')} 1fr`,
							'--row': `${ROW}px`,
							blockSize: (places.length + 1) * ROW,
						} as CSSProperties
					}
				>
					<div aria-rowindex={1} className={styles.head} role='row'>
						<span aria-hidden className={styles.number} />
						{columns.map(({ kind, name }, column) => {
							const isSorted = sort?.column === column;

							return (
								<span
									aria-sort={
										isSorted
											? sort.isDescending
												? 'descending'
												: 'ascending'
											: 'none'
									}
									className={styles.title}
									data-drop={
										drop?.to === column &&
										drop.from !== column
											? drop.from < column
												? 'after'
												: 'before'
											: undefined
									}
									data-kind={kind}
									data-moving={
										drop?.from === column || undefined
									}
									data-pinned={column < pinned || undefined}
									data-title={column}
									style={heldAt(column)}
									// two columns of a result may have the same name
									key={column}
									role='columnheader'
								>
									<button
										onClick={() => {
											// it was moved, and not pressed
											if (moved.current) {
												moved.current = false;
												return;
											}
											sortBy(nextSort(sort, column));
										}}
										onLostPointerCapture={() =>
											setDrop(undefined)
										}
										onPointerDown={(event) => {
											moved.current = false;
											if (event.button === 0)
												grabbed.current = {
													from: column,
													x: event.clientX,
												};
										}}
										onPointerMove={(event) => {
											const grab = grabbed.current;

											if (!grab || event.buttons !== 1)
												return;
											if (
												!drop &&
												Math.abs(
													event.clientX - grab.x,
												) < PULL
											)
												return;

											event.currentTarget.setPointerCapture(
												event.pointerId,
											);

											const over = titleUnder(event);

											if (over !== undefined)
												setDrop({
													from: grab.from,
													to: over,
												});
										}}
										onPointerUp={() => {
											if (drop) {
												moved.current = true;
												onLayout(
													moveColumn(
														layout,
														drop.from,
														drop.to,
													),
												);
											}
											grabbed.current = undefined;
											setDrop(undefined);
										}}
										tabIndex={-1}
										title={titleOf(column)}
										type='button'
									>
										<ColumnMark
											of={source?.columns[column]}
										/>
										<span>{name}</span>
										{isSorted && (
											<span aria-hidden>
												{sort.isDescending ? '↓' : '↑'}
											</span>
										)}
									</button>
									<span
										aria-hidden
										className={styles.edge}
										onDoubleClick={() => {
											const {
												[order[column]!]: _,
												...rest
											} = own;

											onWidths(rest);
										}}
										onPointerDown={(event) => {
											event.stopPropagation();
											event.currentTarget.setPointerCapture(
												event.pointerId,
											);
											pulled.current = {
												from: event.clientX,
												width: event.currentTarget
													.parentElement!.offsetWidth,
											};
										}}
										onPointerMove={(event) => {
											const pull = pulled.current;

											if (pull)
												onWidths({
													...own,
													[order[column]!]: Math.max(
														LEAST_WIDTH,
														pull.width +
															event.clientX -
															pull.from,
													),
												});
										}}
										onLostPointerCapture={() => {
											pulled.current = undefined;
										}}
									/>
								</span>
							);
						})}
					</div>
					{drawn.map((place, index) => {
						const row = firstDrawn + index;

						return (
							<div
								aria-rowindex={row + 2}
								className={styles.row}
								data-edit={
									edits.removed.includes(place)
										? 'removed'
										: place >= given.rows.length
											? 'added'
											: undefined
								}
								key={place}
								role='row'
								style={{ insetBlockStart: (row + 1) * ROW }}
							>
								<span
									aria-hidden
									className={styles.number}
									data-number
									data-row={row}
								>
									{place >= given.rows.length
										? '+'
										: offset + place + 1}
								</span>
								{columns.map(({ kind }, column) => {
									const cell = rows[place]?.[column];
									const isNone =
										cell === null || cell === undefined;
									const isNew = place >= given.rows.length;
									const isWriting =
										writing?.row === row &&
										writing.column === column;
									const isChanged =
										edits.changed[place]?.[
											order[column]!
										] !== undefined;
									const isTaken =
										row >= box.top &&
										row <= box.bottom &&
										column >= box.left &&
										column <= box.right;

									return (
										<span
											aria-selected={isTaken}
											className={styles.cell}
											data-changed={isChanged || undefined}
											data-column={column}
											data-current={
												(row === at.row &&
													column === at.column) ||
												undefined
											}
											data-kind={isNone ? 'none' : kind}
											data-link={
												(!isNone &&
													source?.columns[column]
														?.target !==
														undefined) ||
												undefined
											}
											data-pinned={
												column < pinned || undefined
											}
											data-row={row}
											data-writing={isWriting || undefined}
											id={cellId({ column, row })}
											key={column}
											role='gridcell'
											style={heldAt(column)}
										>
											{isWriting ? (
												<CellEditor
													isNumber={kind === 'number'}
													label={editTexts.cell(
														columns[column]!.name,
													)}
													onCancel={endWriting}
													onDone={(text, step) =>
														take(
															{ column, row },
															text,
															step,
														)
													}
													text={textOf(cell)}
												/>
											) : isNone ? (
												isNew && cell === undefined ? (
													editTexts.byDefault
												) : (
													(nullText ?? 'NULL')
												)
											) : (
												shownText(cell, kind)
											)}
										</span>
									);
								})}
							</div>
						);
					})}
				</div>
				{places.length === 0 && (
					<p className={styles.empty}>
						{rows.length === 0
							? texts.noRows
							: isPartial
								? texts.noMatchesHere(rows.length)
								: texts.noMatches}
					</p>
				)}
			</div>
			{isReading && places.length > 0 && (
				<RowReader
					at={at.column}
					columns={columns}
					followOf={(column) => followOf(at.row, column)}
					number={offset + places[at.row]! + 1}
					row={rows[places[at.row]!]!}
					source={source}
					onClose={() => {
						onReading(false);
						scroller.current?.focus();
					}}
				/>
			)}
		</div>
	);
};
