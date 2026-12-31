import { toast, useDialogs } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { type ReactNode } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { updateConfigAtom } from '../../../store/config.store.ts';
import { useSaveText } from '../../api/save-text.hook.ts';
import { nameOf, parentOf } from '../../files/files.model.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem } from '../../menus/menu.model.ts';
import { type CsvEdits } from './csv-edits.hook.ts';
import { type PlacedColumn } from './csv-layout.hook.ts';
import { type CsvTable } from './csv-table.hook.ts';
import { type CsvFilters, type CsvSort } from './csv.arrange.ts';
import { type CopyForm, copyRows } from './csv.copy.ts';
import { type CellValue } from './csv.edit.ts';
import {
	type CsvKind,
	DATE_READINGS,
	DATE_SHAPES,
	type DateReading,
	type DateShape,
	type NumberReading,
	reshapeDate,
	reshapeNumber,
} from './csv.kinds.ts';
import { SEPARATORS, lineCount, valueAt } from './csv.source.ts';
import { type Conversion } from './CsvDialogs.tsx';

const KINDS: readonly CsvKind[] = ['text', 'number', 'date', 'boolean'];

/** The ways a number is written, each by the one that shows it: `1234.5`. */
const NUMBERS: ReadonlyArray<
	readonly [sample: string, reading: NumberReading]
> = [
	['1234.5', { decimal: '.', thousands: '' }],
	['1234,5', { decimal: ',', thousands: '' }],
	['1.234,5', { decimal: ',', thousands: '.' }],
	['1,234.5', { decimal: '.', thousands: ',' }],
	['1 234,5', { decimal: ',', thousands: ' ' }],
];

const KIND_ICONS = {
	boolean: MENU_ICONS.markResolved,
	date: MENU_ICONS.date,
	number: MENU_ICONS.number,
	text: MENU_ICONS.cellText,
} as const;

const FORMS: readonly CopyForm[] = ['csv', 'markdown', 'json'];

const FORM_ICONS = {
	csv: MENU_ICONS.asCsv,
	json: MENU_ICONS.asJson,
	markdown: MENU_ICONS.source,
} as const;

/** How many values are looked at before a conversion. */
const SAMPLES = 6;

/** How a date that was converted is read from then on. */
const READ_AFTER: Partial<Record<DateShape, DateReading>> = {
	'dd-mm-yyyy': 'dmy',
	'dd/mm/yyyy': 'dmy',
	'mm/dd/yyyy': 'mdy',
	'yyyy-mm-dd': 'iso',
	yyyymmdd: 'compact',
};

/** What stands for a separator in a menu. */
const sign = (separator: string): NonNullable<ReactNode> => (
	<span aria-hidden style={{ inlineSize: '1rem', textAlign: 'center' }}>
		{separator === '\t' ? '⇥' : separator}
	</span>
);

export interface CsvMenusOptions {
	canEdit: boolean;
	columns: readonly PlacedColumn[];
	edits: CsvEdits;
	filters: CsvFilters;
	hasRainbow: boolean;
	/** The lines on show. */
	lines: readonly number[];
	path: string;
	sort: CsvSort | undefined;
	table: CsvTable;
	titleOf: (column: number) => string;
	onConvert: (conversion: Conversion) => void;
	onFilter: (filters: CsvFilters) => void;
	/** Asks what the rows on show say in a column. */
	onFilterAsked: (column: number) => void;
	onSort: (sort: CsvSort | undefined) => void;
	onSummary: (column: number) => void;
}

/** What is selected, as a menu needs it. */
export interface ChosenCells {
	columns: readonly PlacedColumn[];
	lines: readonly number[];
	onCopy: () => void;
	onCut: () => void;
	onPaste: () => void;
}

/**
 * The menus of a table: the one of a title, the one of its cells, and the one of its bar.
 *
 * @param options - the table, and what is done with it
 *
 * @returns what gives each menu
 */
export const useCsvMenus = ({
	canEdit,
	columns,
	edits,
	filters,
	hasRainbow,
	lines,
	onConvert,
	onFilter,
	onFilterAsked,
	onSort,
	onSummary,
	path,
	sort,
	table,
	titleOf,
}: CsvMenusOptions) => {
	const texts = useAppTexts().viewers.csv;
	const dialogs = useDialogs();
	const saveText = useSaveText();
	const updateConfig = useSetAtom(updateConfigAtom);
	const { factsOf, first, look, setColumn, setLook, source } = table;
	const hidden = table.columns.filter(({ look: said }) => said.isHidden);

	/** What is on show, as it is written in the file. */
	const shownRows = () => ({
		rows: lines.map((line) =>
			columns.map(({ index }) => valueAt(source, line, index)),
		),
		titles: columns.map(({ index }) => titleOf(index)),
	});

	const copyText = async (text: string, count: number) => {
		await navigator.clipboard.writeText(text);
		toast(texts.copied(count), { tone: 'success' });
	};

	/** What converts the values of a column: the ones that can be read, and the rest stay. */
	const convertColumn = (
		column: PlacedColumn,
		what: string,
		reshape: (text: string) => string | undefined,
		said: PlacedColumn['look'],
	) => {
		const cells: CellValue[] = [];
		const samples = new Map<string, string>();
		let left = 0;

		for (let line = first; line < lineCount(source); line += 1) {
			const text = valueAt(source, line, column.index);

			if (!text.trim()) continue;

			const value = reshape(text);

			if (value === undefined) left += 1;
			else if (value !== text) {
				cells.push({ column: column.index, line, value });
				if (samples.size < SAMPLES) samples.set(text, value);
			}
		}

		onConvert({
			count: cells.length,
			isOfLines: false,
			left,
			samples: [...samples],
			title: texts.convertTitle(titleOf(column.index)),
			apply: () =>
				edits.setCells(cells, {
					...look,
					columns: {
						...look.columns,
						[column.key]: { ...column.look, ...said },
					},
				}),
		});
	};

	/** How the values of a column are read, shown and written, by what it holds. */
	const formats = (column: PlacedColumn): MenuItem[] => {
		const { index, key, look: said } = column;
		const facts = factsOf(index);
		const kinds: MenuItem = {
			icon: MENU_ICONS.structure,
			label: texts.kind,
			type: 'submenu',
			items: [
				{
					id: 'kind:auto',
					checked: !said.kind,
					icon: MENU_ICONS.reset,
					label: texts.auto,
					onSelect: () => setColumn(key, { kind: undefined }),
				},
				...KINDS.map((kind) => ({
					id: `kind:${kind}`,
					checked: said.kind === kind,
					hint: !said.kind && facts.kind === kind ? '•' : undefined,
					icon: KIND_ICONS[kind],
					label: texts.kinds[kind],
					onSelect: () => setColumn(key, { kind }),
				})),
			],
		};

		if (facts.kind === 'date')
			return [
				kinds,
				{
					icon: MENU_ICONS.read,
					label: texts.readAs,
					type: 'submenu',
					items: DATE_READINGS.map((date) => ({
						id: `read:${date}`,
						checked: facts.date === date,
						icon: MENU_ICONS.date,
						label: texts.dates[date],
						onSelect: () => setColumn(key, { date, kind: 'date' }),
					})),
				},
				{
					icon: MENU_ICONS.hidden,
					label: texts.showAs,
					type: 'submenu',
					items: [
						{
							id: 'show:none',
							checked: !said.shape,
							icon: MENU_ICONS.reset,
							label: texts.asWritten,
							onSelect: () =>
								setColumn(key, { shape: undefined }),
						},
						...DATE_SHAPES.map((shape) => ({
							id: `show:${shape}`,
							checked: said.shape === shape,
							icon: MENU_ICONS.date,
							label: texts.shapes[shape],
							onSelect: () => setColumn(key, { shape }),
						})),
					],
				},
				...(canEdit
					? ([
							{
								icon: MENU_ICONS.convert,
								label: texts.convert,
								type: 'submenu',
								items: DATE_SHAPES.filter(
									(shape) => shape !== 'long',
								).map((shape) => ({
									id: `convert:${shape}`,
									icon: MENU_ICONS.date,
									label: texts.shapes[shape],
									onSelect: () =>
										convertColumn(
											column,
											texts.shapes[shape],
											(text) =>
												reshapeDate(
													text,
													facts.date,
													shape,
												),
											{
												date: READ_AFTER[shape],
												kind: 'date',
												shape: undefined,
											},
										),
								})),
							},
						] satisfies MenuItem[])
					: []),
			];

		if (facts.kind === 'number')
			return [
				kinds,
				{
					icon: MENU_ICONS.read,
					label: texts.readAs,
					type: 'submenu',
					items: NUMBERS.map(([sample, number]) => ({
						id: `read:${sample}`,
						checked:
							facts.number.decimal === number.decimal &&
							facts.number.thousands === number.thousands,
						icon: MENU_ICONS.number,
						label: sample,
						onSelect: () =>
							setColumn(key, { kind: 'number', number }),
					})),
				},
				...(canEdit
					? ([
							{
								icon: MENU_ICONS.convert,
								label: texts.convert,
								type: 'submenu',
								items: NUMBERS.map(([sample, number]) => ({
									id: `convert:${sample}`,
									icon: MENU_ICONS.number,
									label: sample,
									onSelect: () =>
										convertColumn(
											column,
											sample,
											(text) =>
												reshapeNumber(
													text,
													facts.number,
													number,
												),
											{ kind: 'number', number },
										),
								})),
							},
						] satisfies MenuItem[])
					: []),
			];

		return [kinds];
	};

	const rename = async ({ index, title }: PlacedColumn) => {
		const answer = await dialogs.prompt({
			defaultValue: title,
			label: texts.titleLabel,
			title: texts.renameTitle,
		});

		if (typeof answer === 'string') edits.rename(index, answer.trim());
	};

	/** What changes the columns of the file. */
	const columnChanges = (column: PlacedColumn): MenuItem[] => {
		const { index } = column;
		const last = table.columns.length - 1;

		return [
			...(look.hasTitles
				? ([
						{
							id: 'rename',
							icon: MENU_ICONS.rename,
							label: texts.rename,
							onSelect: () => void rename(column),
						},
					] satisfies MenuItem[])
				: []),
			{
				id: 'insert:left',
				icon: MENU_ICONS.add,
				label: texts.insertLeft,
				onSelect: () => edits.insertColumn(index),
			},
			{
				id: 'insert:right',
				icon: MENU_ICONS.add,
				label: texts.insertRight,
				onSelect: () => edits.insertColumn(index + 1),
			},
			{
				id: 'move:left',
				disabled: index === 0,
				icon: MENU_ICONS.moveLeft,
				label: texts.moveLeft,
				onSelect: () => edits.moveColumn(index, index - 1),
			},
			{
				id: 'move:right',
				disabled: index === last,
				icon: MENU_ICONS.moveRight,
				label: texts.moveRight,
				onSelect: () => edits.moveColumn(index, index + 1),
			},
			{
				id: 'remove:column',
				disabled: last === 0,
				icon: MENU_ICONS.remove,
				label: texts.remove,
				tone: 'danger',
				onSelect: () => edits.removeColumns([index]),
			},
		];
	};

	const titleMenu = (column: PlacedColumn): MenuItem[] => {
		const { index, key, look: said } = column;
		const isSorted = sort?.column === index;

		return [
			{
				id: 'sort:up',
				checked: isSorted && !sort.isDescending,
				icon: MENU_ICONS.moveUp,
				label: texts.sortUp,
				onSelect: () => onSort({ column: index, isDescending: false }),
			},
			{
				id: 'sort:down',
				checked: isSorted && sort.isDescending,
				icon: MENU_ICONS.moveDown,
				label: texts.sortDown,
				onSelect: () => onSort({ column: index, isDescending: true }),
			},
			{
				id: 'sort:none',
				disabled: !sort,
				icon: MENU_ICONS.reset,
				label: texts.sortNone,
				onSelect: () => onSort(undefined),
			},
			{ type: 'separator' },
			{
				id: 'filter',
				checked: index in filters,
				icon: MENU_ICONS.filter,
				label: texts.filter,
				onSelect: () => onFilterAsked(index),
			},
			{
				id: 'summary',
				icon: MENU_ICONS.summary,
				label: texts.summary,
				onSelect: () => onSummary(index),
			},
			{ type: 'separator' },
			...formats(column),
			{ type: 'separator' },
			{
				id: 'pin',
				icon: said.isPinned ? MENU_ICONS.unpin : MENU_ICONS.pin,
				label: said.isPinned ? texts.unpin : texts.pin,
				onSelect: () =>
					setColumn(key, { isPinned: !said.isPinned || undefined }),
			},
			{
				id: 'hide',
				disabled: columns.length < 2,
				icon: MENU_ICONS.hide,
				label: texts.hide,
				onSelect: () => setColumn(key, { isHidden: true }),
			},
			{
				id: 'copy:column',
				icon: MENU_ICONS.copy,
				label: texts.copyColumn,
				onSelect: () =>
					void copyText(
						lines
							.map((line) => valueAt(source, line, index))
							.join('\n'),
						lines.length,
					),
			},
			...(canEdit
				? [{ type: 'separator' } as const, ...columnChanges(column)]
				: []),
		];
	};

	const copyForms = (): MenuItem[] =>
		FORMS.map((form) => ({
			id: `copy:${form}`,
			icon: FORM_ICONS[form],
			label: texts.forms[form],
			onSelect: () =>
				void copyText(
					copyRows(shownRows(), form, source.separator),
					lines.length,
				),
		}));

	const cellMenu = ({
		columns: chosen,
		lines: rows,
		onCopy,
		onCut,
		onPaste,
	}: ChosenCells): MenuItem[] => {
		const places = chosen.map(({ index }) => index);
		const from = Math.min(...rows);
		const to = Math.max(...rows);
		// what goes together in the file, and not only on show
		const isTogether = to - from + 1 === rows.length;
		const isAsFile = !sort && Object.keys(filters).length === 0;
		const [column] = chosen;
		const value = valueAt(source, rows[0], column.index);

		return [
			...(canEdit
				? ([
						{
							id: 'cut',
							hint: 'Ctrl+X',
							icon: MENU_ICONS.cut,
							label: texts.cut,
							onSelect: onCut,
						},
					] satisfies MenuItem[])
				: []),
			{
				id: 'copy',
				hint: 'Ctrl+C',
				icon: MENU_ICONS.copy,
				label: texts.copy,
				onSelect: onCopy,
			},
			...(canEdit
				? ([
						{
							id: 'paste',
							hint: 'Ctrl+V',
							icon: MENU_ICONS.paste,
							label: texts.paste,
							onSelect: onPaste,
						},
						{
							id: 'clear',
							icon: MENU_ICONS.clear,
							label: texts.clear,
							onSelect: () => edits.clear(rows, places),
						},
						{
							id: 'fill',
							disabled: rows.length < 2,
							hint: 'Ctrl+D',
							icon: MENU_ICONS.moveToBottom,
							label: texts.fillDown,
							onSelect: () => edits.fill(rows, places),
						},
					] satisfies MenuItem[])
				: []),
			{ type: 'separator' },
			{
				id: 'filter:here',
				icon: MENU_ICONS.filter,
				label: texts.filterHere,
				onSelect: () =>
					onFilter({
						...filters,
						[column.index]: { kind: 'values', values: [value] },
					}),
			},
			{ type: 'separator' },
			...(canEdit
				? ([
						{
							icon: MENU_ICONS.rows,
							label: texts.row,
							type: 'submenu',
							items: [
								{
									id: 'row:above',
									icon: MENU_ICONS.add,
									label: texts.insertAbove,
									onSelect: () =>
										edits.insertRow(rows[0], false),
								},
								{
									id: 'row:below',
									icon: MENU_ICONS.add,
									label: texts.insertBelow,
									onSelect: () =>
										edits.insertRow(rows.at(-1)!, true),
								},
								{
									id: 'row:duplicate',
									disabled: !isTogether,
									icon: MENU_ICONS.duplicate,
									label: texts.duplicate,
									onSelect: () =>
										edits.duplicateRows(from, to),
								},
								{
									id: 'row:up',
									disabled:
										!isTogether ||
										!isAsFile ||
										from <= first,
									icon: MENU_ICONS.moveUp,
									label: texts.moveUp,
									onSelect: () =>
										edits.moveRows(from, to, -1),
								},
								{
									id: 'row:down',
									disabled:
										!isTogether ||
										!isAsFile ||
										to >= lineCount(source) - 1,
									icon: MENU_ICONS.moveDown,
									label: texts.moveDown,
									onSelect: () => edits.moveRows(from, to, 1),
								},
								{
									id: 'row:remove',
									icon: MENU_ICONS.remove,
									label: texts.remove,
									tone: 'danger',
									onSelect: () => edits.removeRows(rows),
								},
							],
						},
						{
							icon: MENU_ICONS.split,
							items: columnChanges(column),
							label: texts.columns,
							type: 'submenu',
						},
					] satisfies MenuItem[])
				: []),
			{
				icon: MENU_ICONS.copy,
				label: texts.copyAs,
				items: copyForms(),
				type: 'submenu',
			},
		];
	};

	const otherSeparator = async (apply: (separator: string) => void) => {
		const answer = await dialogs.prompt({
			hint: texts.otherSeparatorHint,
			label: texts.separator,
			required: true,
			title: texts.separator,
			validate: (typed) =>
				typed.length === 1 && !/[\n\r"]/u.test(typed)
					? undefined
					: texts.otherSeparatorHint,
		});

		if (answer) apply(answer);
	};

	const convertSeparator = (separator: string) =>
		onConvert({
			apply: () => edits.convertSeparator(separator),
			count: edits.tellSeparator(separator),
			isOfLines: true,
			left: 0,
			samples: [],
			title: texts.convertTitle(texts.separator.toLowerCase()),
		});

	const separatorMenu = (): MenuItem[] => [
		{
			id: 'separator:auto',
			checked: !look.separator,
			icon: MENU_ICONS.reset,
			label: texts.auto,
			onSelect: () => setLook({ separator: undefined }),
		},
		...SEPARATORS.map((separator) => ({
			id: `separator:${separator}`,
			checked: look.separator === separator,
			hint:
				!look.separator && source.separator === separator
					? '•'
					: undefined,
			label: texts.separators[separator],
			leading: sign(separator),
			onSelect: () => setLook({ separator }),
		})),
		{
			id: 'separator:other',
			checked:
				look.separator !== undefined &&
				!SEPARATORS.some((one) => one === look.separator),
			icon: MENU_ICONS.more,
			label: texts.otherSeparator,
			onSelect: () =>
				void otherSeparator((separator) => setLook({ separator })),
		},
		...(canEdit
			? ([
					{ type: 'separator' },
					{
						icon: MENU_ICONS.convert,
						label: texts.convert,
						type: 'submenu',
						items: SEPARATORS.filter(
							(separator) => separator !== source.separator,
						).map((separator) => ({
							id: `convert:${separator}`,
							label: texts.separators[separator],
							leading: sign(separator),
							onSelect: () => convertSeparator(separator),
						})),
					},
				] satisfies MenuItem[])
			: []),
	];

	const exportRows = () =>
		saveText({
			folder: parentOf(path) || undefined,
			name: nameOf(path).replace(/(?=\.[^.]+$)/u, '-2'),
			text: `${copyRows(shownRows(), 'csv', source.separator)}\n`,
			title: texts.export,
		});

	const optionsMenu = (): MenuItem[] => [
		{
			id: 'titles',
			checked: look.hasTitles,
			icon: MENU_ICONS.rows,
			label: texts.hasTitles,
			onSelect: () => setLook({ hasTitles: !look.hasTitles }),
		},
		{
			id: 'rainbow',
			checked: hasRainbow,
			icon: MENU_ICONS.color,
			label: texts.rainbow,
			onSelect: () =>
				void updateConfig((current) => ({
					...current,
					editor: { ...current.editor, rainbowColumns: !hasRainbow },
				})),
		},
		...(hidden.length > 0
			? ([
					{
						id: 'hidden',
						icon: MENU_ICONS.hidden,
						label: texts.showHidden(hidden.length),
						onSelect: () =>
							setLook({
								columns: Object.fromEntries(
									Object.entries(look.columns).map(
										([key, said]) => [
											key,
											{ ...said, isHidden: undefined },
										],
									),
								),
							}),
					},
				] satisfies MenuItem[])
			: []),
		{ type: 'separator' },
		...(canEdit
			? ([
					{
						id: 'row:end',
						icon: MENU_ICONS.add,
						label: texts.addToEnd,
						onSelect: () => edits.addRow(),
					},
				] satisfies MenuItem[])
			: []),
		{
			icon: MENU_ICONS.copy,
			items: copyForms(),
			label: texts.copyAs,
			type: 'submenu',
		},
		{
			id: 'export',
			icon: MENU_ICONS.export,
			label: texts.export,
			onSelect: () => void exportRows(),
		},
	];

	/** The name of what separates the fields. */
	const separatorName =
		(texts.separators as Record<string, string>)[source.separator] ??
		source.separator;

	return {
		cellMenu,
		optionsMenu,
		separatorMenu,
		separatorName,
		titleMenu,
	};
};
