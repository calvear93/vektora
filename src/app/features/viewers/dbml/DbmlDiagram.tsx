import { Button, Input, Tooltip, useTheme } from '#libs/ui-core';
import {
	type ChangeEvent,
	type KeyboardEvent,
	type MouseEvent,
	useEffect,
	useEffectEvent,
	useRef,
	useState,
} from 'react';
import { flushSync } from 'react-dom';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../../menus/menu.model.ts';
import { usePannedLayer } from '../shell/panned-layer.hook.ts';
import { BarTools } from '../shell/BarTools.tsx';
import { Minimap } from '../shell/Minimap.tsx';
import { SheetPill } from '../shell/SheetPill.tsx';
import { ViewerNote } from '../shell/ViewerNote.tsx';
import { copyPicture, type PictureKind, pictureOf } from './dbml.export.ts';
import {
	around,
	boxAtLine,
	type DbRef,
	type DbLayout,
	type DbSchema,
	type DbTable,
	findInSchema,
	HEADER_HEIGHT,
	layoutDiagram,
	readParseError,
	type RefLine,
	ROW_HEIGHT,
	titleOf,
	touches,
} from './dbml.model.ts';
import { SQL_DIALECTS, type SqlDialect, toSql } from './dbml.sql.ts';
import {
	boxMenu,
	columnMenu,
	type DesignActions,
	groundMenu,
	refMenu,
	zoneMenu,
} from './design/design-menu.tsx';
import { type DesignProps, useDesign } from './design/design.hook.ts';
import {
	arranged,
	freeName,
	freePlace,
	GRID,
	kindOf,
	NOTHING_CHOSEN,
	partsOf,
	refKey,
	refKind,
	tagsOf,
	usualSchema,
} from './design/design.model.ts';
import {
	CompareDialog,
	type CompareDialogProps,
} from './design/CompareDialog.tsx';
import { DesignBar } from './design/DesignBar.tsx';
import { DesignPanel } from './design/DesignPanel.tsx';
import { type Gesture, useGestures } from './design/gestures.hook.ts';
import { PlainDialog } from './design/PlainDialog.tsx';
import { type BoxKind } from './dbml.edit.ts';
import {
	Guides,
	type Pointed,
	Relation,
	RelationHit,
	Table,
	Zone,
} from './DbmlShapes.tsx';
import styles from './DbmlDiagram.module.css';
import designStyles from './design/Design.module.css';

/** How long the text rests before it is read again: a person is still writing it. */
const PARSE_DELAY = 200;

/** How wide the diagram is, at least, to have the properties beside it at first. */
const PANEL_FROM = 700;

const NOTHING: DbSchema = { refs: [], tables: [] };

const NO_LAYOUT: DbLayout = { folded: [], tables: {} };

const parse = async (text: string, isExtended: boolean): Promise<DbSchema> => {
	// the parser is a chunk of its own: it is brought when the first diagram is drawn
	const { parseDbml } = await import('./dbml.parse.ts');

	return parseDbml(text, isExtended);
};

export interface DbmlToolLabels {
	copied: string;
	copyName: string;
	copyPng: string;
	copySvg: string;
	default: string;
	export: string;
	find: string;
	findCount: (at: number, all: number) => string;
	findNext: string;
	findPrevious: string;
	/** What each mark of a column means, said whole. */
	flags: Record<'AI' | 'FK' | 'IX' | 'NN' | 'PK' | 'U', string>;
	focus: string;
	fold: (name: string) => string;
	foldAll: string;
	goToText: string;
	inactive: string;
	kinds: Record<NonNullable<DbTable['kind']>, string>;
	minimap: string;
	noPicture: string;
	onDelete: string;
	onUpdate: string;
	reorder: string;
	savePng: string;
	saveSvg: string;
	saved: string;
	sql: Record<SqlDialect, string>;
	unfocus: string;
	unfold: (name: string) => string;
	unfoldAll: string;
}

export interface DbmlDiagramProps {
	/** The DBML text the diagram is drawn from. */
	text: string;
	labels: {
		/** Said when the text cannot be read, with where and why (`3:1 Expect a closing brace`). */
		invalid: (reason: string) => string;
		/** The name of the drawing, for who cannot see it. */
		diagram: string;
		/** Said when the text has no table. */
		empty: string;
		tools: DbmlToolLabels;
	};
	/** What the diagram is changed with; without it, it is only looked at. */
	design?: DesignProps;
	/** Whether the text may have what is only of `.vdbml`. */
	isExtended?: boolean;
	/** The line of the text the cursor is on: its table is pointed out. */
	line?: number;
	/** Where the person left the boxes, when it is kept somewhere. */
	layout?: DbLayout;
	/** Told where the boxes are once the person moves or folds one. */
	onLayout?: (layout: DbLayout, schema: DbSchema) => void;
	/** Writes the picture in a file the person chooses; whether it was written. */
	onSave?: (
		kind: PictureKind,
		picture: string,
		size: { height: number; width: number },
	) => Promise<boolean>;
	/** Told that something was done, in a few words. */
	onSaid?: (words: string, isWrong?: boolean) => void;
	/** Shows a line of the text: the one a table or a column is written on. */
	onShow?: (line: number) => void;
	/** Takes the statements that create the tables, for a database. */
	onSql?: (sql: string, dialect: SqlDialect) => void;
}

/**
 * The tables of a DBML text and their relations, as a diagram that can be dragged and
 * zoomed, with its enums, its groups and its notes. A table goes where it is dragged and
 * folds to its head; while the text cannot be read the last diagram stays, with what is
 * wrong.
 *
 * @param props - dbml diagram props
 *
 * @returns dbml diagram
 */
export const DbmlDiagram = ({
	design,
	isExtended = false,
	labels,
	layout: kept,
	line: writtenLine,
	onLayout,
	onSaid,
	onSave,
	onShow,
	onSql,
	text,
}: DbmlDiagramProps) => {
	const { reducedMotion } = useTheme();
	const isFirst = useRef(true);
	const canvas = useRef<SVGSVGElement>(null);
	const [schema, setSchema] = useState<DbSchema>();
	const [problem, setProblem] = useState<string>();
	const [pointed, setPointed] = useState<Pointed>();
	const [focused, setFocused] = useState<string>();
	const [own, setOwn] = useState(NO_LAYOUT);
	const [sought, setSought] = useState('');
	const [at, setAt] = useState(0);
	/** What the pointer is doing with the diagram. */
	const [gesture, setGesture] = useState<Gesture>();
	/** The tag that is shown alone. */
	const [only, setOnly] = useState<string>();
	/** What is given another name, over where it is drawn. */
	const [renaming, setRenaming] = useState<{ id: string; column?: string }>();
	/** Whether the properties are at the side; until it is said, when there is room. */
	const [isPanelAsked, setPanelOpen] = useState<boolean>();
	const [isRoomy, setRoomy] = useState(false);
	const isPanelOpen = isPanelAsked ?? isRoomy;
	const frame = useRef<HTMLDivElement>(null);
	const [isLeaving, setLeaving] = useState(false);
	/** What a file is asked for, and what came of comparing one. */
	const [wanted, setWanted] = useState<'compare' | 'import'>('import');
	const [compared, setCompared] =
		useState<Pick<CompareDialogProps, 'changes' | 'other'>>();
	const fileInput = useRef<HTMLInputElement>(null);
	const isGroundPressed = useRef(false);
	const layout = kept ?? own;
	const shown = schema ?? NOTHING;
	const carried = gesture?.kind === 'boxes' ? gesture : undefined;
	const diagram = layoutDiagram(
		shown,
		carried
			? {
					...layout,
					tables: { ...layout.tables, ...carried.places },
				}
			: layout,
	);
	const {
		centre,
		fit,
		follow,
		goTo,
		grab,
		hold,
		isDragged,
		isWhole,
		layer,
		pane,
		pointAt,
		reveal,
		scale,
		setScale,
		zoom,
	} = usePannedLayer(carried?.own ?? diagram, reducedMotion);
	const hovered = pointed?.table.id;
	const near = focused === undefined ? undefined : around(shown, focused);
	const matches = findInSchema(shown, sought);
	const match = matches[at];
	const written =
		writtenLine === undefined ? undefined : boxAtLine(shown, writtenLine);
	const writtenId = written?.table;

	useEffect(() => {
		let isCurrent = true;

		// the first text is read at once, the next ones when the writing rests
		const timer = setTimeout(
			async () => {
				try {
					const read = await parse(text, isExtended);

					if (!isCurrent) return;

					setSchema(read);
					setProblem(undefined);
				} catch (error) {
					if (isCurrent) setProblem(readParseError(error));
				}
			},
			isFirst.current ? 0 : PARSE_DELAY,
		);

		isFirst.current = false;

		return () => {
			isCurrent = false;
			clearTimeout(timer);
		};
	}, [isExtended, text]);

	const revealWritten = useEffectEvent((id: string) => {
		const box = diagram.tables.find(({ table }) => table.id === id);

		if (box) reveal(box);
	});

	// the diagram goes with who writes: the table the cursor enters comes in sight
	useEffect(() => {
		if (writtenId !== undefined) revealWritten(writtenId);
	}, [writtenId]);

	const isDesign = design !== undefined;

	useEffect(() => {
		const element = frame.current;

		if (!isDesign || !element) return;

		const observer = new ResizeObserver(() =>
			setRoomy(element.clientWidth >= PANEL_FROM),
		);

		observer.observe(element);

		return () => observer.disconnect();
	}, [isDesign]);

	const maker = useDesign({
		design,
		layout,
		onSaid,
		schema: shown,
		text,
		onLayout: (next, made) => {
			setOwn(next);
			onLayout?.(next, made);
		},
		onRead: (made) => {
			setSchema(made);
			setProblem(undefined);
		},
	});
	const change = maker.move;
	const { select } = maker;
	// what is chosen is only what there still is
	const chosen = maker.selection.ids.filter((id) =>
		shown.tables.some((table) => table.id === id),
	);
	const chosenRef = shown.refs.find(
		(ref) => refKey(ref) === maker.selection.ref,
	);
	const selection = { ...maker.selection, ids: chosen };

	const fold = (id: string) =>
		change({
			...layout,
			folded: layout.folded.includes(id)
				? layout.folded.filter((other) => other !== id)
				: [...layout.folded, id],
		});

	const foldable = shown.tables.filter(({ kind }) => kind !== 'note');
	const isAllFolded =
		foldable.length > 0 &&
		foldable.every(({ id }) => layout.folded.includes(id));

	const showMatch = (all: typeof matches, next: number) => {
		const index = all.length === 0 ? 0 : (next + all.length) % all.length;
		const box = diagram.tables.find(
			({ table }) => table.id === all[index]?.table,
		);

		setAt(index);

		if (box) goTo(box);
	};

	const stateOf = ({ ref }: RefLine) => {
		if (ref === chosenRef) return 'chosen';
		if (near)
			return ref.from.table === focused || ref.to.table === focused
				? 'active'
				: 'dim';
		if (chosen.some((id) => touches(ref, id))) return 'active';

		if (hovered === undefined) return;

		return touches(ref, hovered) ? 'active' : 'dim';
	};

	const flowOf = ({ ref }: RefLine) => {
		if (!ref.isAnimated && !chosen.some((id) => touches(ref, id))) return;

		return reducedMotion ? 'still' : 'moving';
	};

	const tableUnder = (target: EventTarget) =>
		target instanceof Element
			? target.closest('[data-table]')?.getAttribute('data-table')
			: undefined;

	const lineUnder = (target: EventTarget) => {
		const id = tableUnder(target);
		const table = shown.tables.find((one) => one.id === id);
		const column =
			target instanceof Element
				? target.closest('[data-column]')?.getAttribute('data-column')
				: undefined;

		return (
			table?.columns.find(({ name }) => name === column)?.line ??
			table?.line
		);
	};

	const copy = async (kind: 'png' | 'svg') => {
		const svg = canvas.current;

		if (!svg) return;

		try {
			const picture = pictureOf(svg, diagram);

			if (kind === 'svg') await navigator.clipboard.writeText(picture);
			else await copyPicture(picture, diagram);

			onSaid?.(labels.tools.copied);
		} catch {
			onSaid?.(labels.tools.noPicture, true);
		}
	};

	const save = async (kind: PictureKind) => {
		const svg = canvas.current;

		if (!svg || !onSave) return;

		try {
			if (await onSave(kind, pictureOf(svg, diagram), diagram))
				onSaid?.(labels.tools.saved);
		} catch {
			onSaid?.(labels.tools.noPicture, true);
		}
	};

	const exports = (): MenuItem[] => [
		{
			id: 'svg',
			icon: MENU_ICONS.copy,
			label: labels.tools.copySvg,
			onSelect: () => void copy('svg'),
		},
		{
			id: 'png',
			icon: MENU_ICONS.copy,
			label: labels.tools.copyPng,
			onSelect: () => void copy('png'),
		},
		...(onSave
			? ([
					{ type: 'separator' },
					{
						id: 'save:svg',
						icon: MENU_ICONS.save,
						label: labels.tools.saveSvg,
						onSelect: () => void save('svg'),
					},
					{
						id: 'save:png',
						icon: MENU_ICONS.save,
						label: labels.tools.savePng,
						onSelect: () => void save('png'),
					},
				] satisfies MenuItem[])
			: []),
		...(onSql
			? ([
					{ type: 'separator' },
					...SQL_DIALECTS.map((dialect): MenuItem => ({
						id: `sql:${dialect}`,
						icon: MENU_ICONS.structure,
						label: labels.tools.sql[dialect],
						onSelect: () => onSql(toSql(shown, dialect), dialect),
					})),
				] satisfies MenuItem[])
			: []),
	];

	const places = () =>
		Object.fromEntries(
			diagram.tables.map(({ table, x, y }) => [table.id, { x, y }]),
		);
	const edit: DesignActions['edit'] = (edits, options) => {
		hold();
		maker.edit(edits, { places: places(), ...options });
	};
	const boxOf = (id: string | undefined) =>
		diagram.tables.find(({ table }) => table.id === id);
	const nameFor = (base: string, kind: BoxKind, space: string) =>
		freeName(base, (name) =>
			shown.tables.some((table) => {
				const parts = partsOf(table);

				return (
					kindOf(table) === kind &&
					parts.name === name &&
					parts.schema === space
				);
			}),
		);

	const add = (kind: BoxKind, at?: { x: number; y: number }) => {
		if (!design) return;

		const { names } = design.texts;
		const space = kind === 'note' ? '' : usualSchema(shown);
		const size = { height: 120, width: 200 };
		const middle = pointAt();

		edit(
			{
				do: 'add',
				kind,
				name: nameFor(names[kind], kind, space),
				schema: space,
				...(kind === 'note' && { text: names.noteText }),
				...(kind === 'enum' && { text: names.value }),
			},
			{
				place: freePlace(
					diagram.tables,
					at ?? {
						x: middle.x - size.width / 2,
						y: middle.y - size.height / 2,
					},
					size,
				),
			},
		);
	};

	const addColumn = (table: DbTable) => {
		if (!design) return;

		const { names } = design.texts;
		const column = freeName(
			table.kind === 'enum' ? names.value : names.column,
			(name) => table.columns.some((one) => one.name === name),
		);

		edit(
			{ column, do: 'column.add', id: table.id },
			{ select: { column, ids: [table.id] } },
		);
	};

	const duplicate = (table: DbTable) => {
		const { name, schema: space } = partsOf(table);
		const box = boxOf(table.id);

		edit(
			{
				do: 'duplicate',
				id: table.id,
				name: nameFor(`${name}_2`, kindOf(table), space),
			},
			box && { place: { x: box.x + GRID * 3, y: box.y + GRID * 3 } },
		);
	};

	const remove = () => {
		if (!design) return;

		const said = design.texts.removed;
		const [id = ''] = chosen;

		if (chosenRef) {
			if (!chosenRef.isSoft)
				edit(
					{ do: 'ref.remove', ref: chosenRef },
					{ said, select: NOTHING_CHOSEN },
				);
		} else if (chosen.length === 1 && selection.column !== undefined)
			edit(
				{ column: selection.column, do: 'column.remove', id },
				{ said, select: { ids: [id] } },
			);
		else if (chosen.length > 0)
			edit(
				{ do: 'remove', ids: chosen },
				{ said, select: NOTHING_CHOSEN },
			);
	};

	const moveTo = (moved: DbLayout['tables']) =>
		change({ ...layout, tables: { ...layout.tables, ...moved } });

	const chosenBoxes = diagram.tables.filter(({ table }) =>
		chosen.includes(table.id),
	);

	const tidy = () => {
		change({ ...layout, tables: {} });
		fit();
	};

	const { cancel, handlers } = useGestures({
		chosen,
		diagram,
		gesture,
		isDesign,
		onGesture: (next) => {
			if (next?.kind === 'boxes' && design) hold();
			setGesture(next);
		},
		pointAt,
		scale,
		onArea: (ids) => select({ ids }),
		onColumn: (id, column, before) =>
			edit(
				{ before, column, do: 'column.move', id },
				{ select: { column, ids: [id] } },
			),
		onMove: (moved) => {
			moveTo(moved);
			if (design && Object.keys(moved).some((id) => !chosen.includes(id)))
				select({ ids: Object.keys(moved) });
		},
		onPress: (id, column, isAdded) => {
			if (!design) return;

			if (isAdded)
				select({
					ids: chosen.includes(id)
						? chosen.filter((one) => one !== id)
						: [...chosen, id],
				});
			else select({ column, ids: [id] });
		},
		onRef: (from, to) => {
			const columnOf = (end: DbRef['from']) =>
				boxOf(end.table)?.table.columns.find(
					({ name }) => name === end.column,
				);
			const start = columnOf(from);
			const end = columnOf(to);

			if (!start || !end || !design) return;

			edit(
				{ do: 'ref.add', from, kind: refKind(start, end), to },
				{
					said: design.texts.refCreated,
					select: { ids: [from.table] },
				},
			);
		},
	});

	const commonMenu = (
		table: DbTable,
		line: number | undefined,
	): MenuItem[] => [
		...(onShow && line !== undefined
			? ([
					{
						id: 'text',
						icon: MENU_ICONS.source,
						label: labels.tools.goToText,
						onSelect: () => onShow(line),
					},
				] satisfies MenuItem[])
			: []),
		{
			id: 'focus',
			icon: MENU_ICONS.read,
			label:
				focused === table.id
					? labels.tools.unfocus
					: labels.tools.focus,
			onSelect: () =>
				setFocused(focused === table.id ? undefined : table.id),
		},
		...(table.kind === 'note'
			? []
			: ([
					{
						id: 'fold',
						icon: layout.folded.includes(table.id)
							? MENU_ICONS.expand
							: MENU_ICONS.collapse,
						label: layout.folded.includes(table.id)
							? labels.tools.unfold(titleOf(table))
							: labels.tools.fold(titleOf(table)),
						onSelect: () => fold(table.id),
					},
				] satisfies MenuItem[])),
		{ type: 'separator' },
		{
			id: 'copy',
			icon: MENU_ICONS.copy,
			label: labels.tools.copyName,
			onSelect: () => void navigator.clipboard.writeText(titleOf(table)),
		},
	];

	const ask = (what: 'compare' | 'import') => {
		// the input is of what is asked before it opens
		flushSync(() => setWanted(what));
		fileInput.current?.click();
	};

	const takeFile = async (event: ChangeEvent<HTMLInputElement>) => {
		const file = event.target.files?.[0];

		// the same one can be chosen again
		event.target.value = '';
		if (!file || !design) return;

		const { mergeDbml, readSchemaFile, readText } =
			await import('./dbml.merge.ts');
		const { compare, import: words, wrong } = design.texts;

		try {
			const read = await readSchemaFile(file.name, await readText(file));

			if (wanted === 'compare') {
				const { compareSchemas } = await import('./dbml.compare.ts');

				if (read.schema.tables.length === 0)
					return onSaid?.(compare.nothing(file.name), true);

				return setCompared({
					changes: compareSchemas(shown, read.schema),
					other: file.name,
				});
			}
			if (read.schema.tables.length === 0)
				return onSaid?.(words.nothing(file.name), true);

			maker.rewrite((now) => {
				const merged = mergeDbml(
					now,
					design.isExtended,
					read.text,
					read.loose,
				);

				return Promise.resolve({
					said: words.done(merged.added.length, merged.known),
					text: merged.text,
				});
			});
		} catch (error) {
			onSaid?.(wrong(readParseError(error)), true);
		}
	};

	const showOwnMenu = (event: MouseEvent) => {
		// the pane has a menu of its own, for where there is nothing
		if (design || tableUnder(event.target)) event.stopPropagation();

		const id = tableUnder(event.target);
		const table = shown.tables.find((one) => one.id === id);
		const line = lineUnder(event.target);

		if (!design)
			return (
				table &&
				showMenu(event, commonMenu(table, line), {
					label: titleOf(table),
				})
			);

		const at = pointAt(event);
		const { texts } = design;
		const actions: DesignActions = {
			addColumn,
			duplicate,
			edit,
			fit,
			remove,
			rename: setRenaming,
			schema: shown,
			select,
			texts,
			tidy,
			add: (kind) => add(kind, at),
			arrange: (how) => moveTo(arranged(chosenBoxes, how)),
			ask: async (title, done) => {
				const name = await design.ask(title);

				if (name) done(name);
			},
			tag: ({ id: own }) => {
				select({ ids: [own] });
				setPanelOpen(true);
				requestAnimationFrame(() =>
					document
						.querySelector<HTMLElement>('[data-design-tags] input')
						?.focus(),
				);
			},
		};
		const under = (name: string) =>
			event.target instanceof Element
				? event.target
						.closest(`[data-${name}]`)
						?.getAttribute(`data-${name}`)
				: undefined;
		const reference = shown.refs.find(
			(ref) => refKey(ref) === under('ref'),
		);
		const group = shown.groups?.find(({ name }) => name === under('group'));

		if (reference) {
			const entries = refMenu(actions, reference);

			select({ ids: [], ref: refKey(reference) });

			return (
				entries.length > 0 &&
				showMenu(event, entries, {
					label: reference.isSoft ? texts.use : texts.relation,
				})
			);
		}
		if (group)
			return showMenu(event, zoneMenu(actions, group), {
				label: group.name,
			});
		if (!table)
			return showMenu(event, groundMenu(actions), { label: texts.bar });

		const column = table.columns.find(
			({ name }) => name === under('column'),
		);

		if (column) {
			select({ column: column.name, ids: [table.id] });

			return showMenu(event, columnMenu(actions, table, column), {
				label: column.name,
			});
		}

		const ids = chosen.includes(table.id) ? chosen : [table.id];

		if (ids !== chosen || selection.column !== undefined) select({ ids });

		return showMenu(
			event,
			[
				...boxMenu(actions, table, ids),
				{ type: 'separator' },
				...commonMenu(table, line),
			],
			{ label: titleOf(table) },
		);
	};

	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key === 'Escape') {
			if (cancel()) return;
			if (focused !== undefined) return setFocused(undefined);
		}
		if (!design || event.target !== event.currentTarget)
			return grab.onKeyDown(event);

		const isCtrl = event.ctrlKey || event.metaKey;
		const key = event.key.toLowerCase();
		const [id = ''] = chosen;
		const box = boxOf(id);
		const step = {
			arrowdown: { x: 0, y: GRID },
			arrowleft: { x: -GRID, y: 0 },
			arrowright: { x: GRID, y: 0 },
			arrowup: { x: 0, y: -GRID },
		}[key];

		if (isCtrl && key === 'z') (event.shiftKey ? maker.redo : maker.undo)();
		else if (isCtrl && key === 'y') maker.redo();
		else if (isCtrl && key === 'a')
			select({ ids: shown.tables.map((table) => table.id) });
		else if (isCtrl && key === 'd' && box && chosen.length === 1)
			duplicate(box.table);
		else if (isCtrl) return;
		else if (key === 'delete' || key === 'backspace') remove();
		else if (key === 'escape') select(NOTHING_CHOSEN);
		else if (key === 'f2' && box && chosen.length === 1)
			setRenaming({ column: selection.column, id });
		else if (step && chosen.length > 0 && !event.altKey) {
			hold();
			moveTo(
				Object.fromEntries(
					chosenBoxes.map(({ table, x, y }) => [
						table.id,
						{ x: x + step.x, y: y + step.y },
					]),
				),
			);
		} else return grab.onKeyDown(event);

		event.preventDefault();
		event.stopPropagation();
	};

	const renamed = renaming && boxOf(renaming.id);
	const renamedRow = renamed?.table.columns.findIndex(
		({ name }) => name === renaming?.column,
	);
	const endRename = (name: string | null) => {
		const what = renaming;

		setRenaming(undefined);
		pane.current?.focus({ preventScroll: true });
		if (!what || !renamed || name === null) return;

		const { column, id } = what;

		if (name.trim() === (column ?? partsOf(renamed.table).name)) return;

		if (column === undefined) edit({ do: 'rename', id, name });
		else
			edit(
				{ column, do: 'column.rename', id, name },
				{ select: { column: name.trim(), ids: [id] } },
			);
	};

	const isAbove = (line: RefLine) =>
		/^(?:active|chosen)$/u.test(stateOf(line) ?? '');
	const above = diagram.refs.filter(isAbove);
	const below = diagram.refs.filter((line) => !isAbove(line));
	const isMoved = Object.keys(layout.tables).length > 0;
	const marks = pointed?.column
		? [
				pointed.column.isPrimary ? labels.tools.flags.PK : '',
				pointed.column.isForeign ? labels.tools.flags.FK : '',
				pointed.column.isNotNull ? labels.tools.flags.NN : '',
				pointed.column.isUnique ? labels.tools.flags.U : '',
				pointed.column.isIncrement ? labels.tools.flags.AI : '',
				pointed.column.isIndexed ? labels.tools.flags.IX : '',
			].filter((mark) => mark !== '')
		: [];
	const said = pointed?.column ?? pointed?.table;
	const tied =
		pointed === undefined
			? []
			: shown.refs.filter(
					(ref) =>
						!ref.isSoft &&
						touches(ref, pointed.table.id) &&
						(ref.isInactive ||
							ref.name !== undefined ||
							ref.onDelete !== undefined ||
							ref.onUpdate !== undefined) &&
						(pointed.column === undefined ||
							(ref.from.table === pointed.table.id &&
								ref.from.column === pointed.column.name) ||
							(ref.to.table === pointed.table.id &&
								ref.to.column === pointed.column.name)),
				);
	const hasCard =
		pointed !== undefined &&
		(said?.note !== undefined ||
			marks.length > 0 ||
			pointed.column?.default !== undefined ||
			tied.length > 0);

	const wired = gesture?.kind === 'wire' ? boxOf(gesture.from.table) : null;
	const wireFrom = wired &&
		gesture?.kind === 'wire' && {
			x:
				gesture.to.x < wired.x + wired.width / 2
					? wired.x
					: wired.x + wired.width,
			y:
				wired.y +
				HEADER_HEIGHT +
				ROW_HEIGHT *
					(wired.table.columns.findIndex(
						({ name }) => name === gesture.from.column,
					) +
						0.5),
		};

	const viewer = (
		<div className={styles.viewer}>
			{/* the diagram takes the keyboard as a whole: `+`, `-` and `0` move it */}
			{/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the pane of a drawing: its keys and its drag move it, and what is in it is said by the drawing */}
			<div
				className={styles.pane}
				data-own-zoom
				ref={pane}
				{...grab}
				onKeyDown={onKeyDown}
				onPointerUp={() => {
					grab.onPointerUp();

					// a press on the ground lets go of what was chosen
					if (isGroundPressed.current && !isDragged())
						select(NOTHING_CHOSEN);
					isGroundPressed.current = false;
				}}
			>
				<svg
					aria-label={labels.diagram}
					className={styles.canvas}
					{...handlers}
					data-carrying={carried ? '' : undefined}
					data-design={design ? '' : undefined}
					data-wiring={gesture?.kind === 'wire' ? '' : undefined}
					onClick={(event) => {
						const key =
							event.target instanceof Element &&
							event.target.getAttribute('data-ref');

						if (key && !isDragged()) select({ ids: [], ref: key });
					}}
					onContextMenu={showOwnMenu}
					onDoubleClick={(event) => {
						if (isDragged()) return;

						const id = tableUnder(event.target);
						const line = lineUnder(event.target);

						if (!design) {
							if (line !== undefined) onShow?.(line);

							return;
						}
						if (!id) return;

						const column =
							event.target instanceof Element
								? event.target
										.closest('[data-column]')
										?.getAttribute('data-column')
								: undefined;
						const row = shown.tables
							.find((table) => table.id === id)
							?.columns.find(({ name }) => name === column);

						// the traits of a type are words of the format
						if (row?.isField || row?.direction === 'returns')
							return;

						setRenaming({ column: row?.name, id });
					}}
					onPointerDown={(event) => {
						isGroundPressed.current =
							event.button === 0 &&
							!event.shiftKey &&
							!(
								event.target instanceof Element &&
								event.target.closest(
									'[data-table], [data-ref], [data-editable]',
								)
							);
						handlers.onPointerDown(event);
					}}
					ref={canvas}
					role='img'
				>
					<g ref={layer}>
						{/* a table dragged before the start takes the start with it */}
						<g
							data-origin=''
							transform={`translate(${-(carried?.own ?? diagram).x} ${-(carried?.own ?? diagram).y})`}
						>
							{diagram.groups.map((zone) => (
								<Zone
									isEditable={design !== undefined}
									key={zone.group.name}
									zone={zone}
								/>
							))}
							{below.map((line) => (
								<Relation
									flow={flowOf(line)}
									key={line.path}
									line={line}
									state={stateOf(line)}
								/>
							))}
							{design &&
								diagram.refs.map((line) => (
									<RelationHit key={line.path} line={line} />
								))}
							<g>
								{diagram.tables.map((box) => (
									<Table
										box={box}
										found={
											match?.table === box.table.id
												? match
												: undefined
										}
										isActive={
											hovered === box.table.id ||
											focused === box.table.id
										}
										aimed={
											gesture?.kind === 'wire' &&
											gesture.over?.table === box.table.id
												? gesture.over
												: undefined
										}
										column={
											chosen.length === 1 &&
											chosen[0] === box.table.id
												? selection.column
												: undefined
										}
										hasPorts={
											design !== undefined &&
											hovered === box.table.id
										}
										isChosen={
											design !== undefined &&
											chosen.includes(box.table.id)
										}
										isDim={
											(near !== undefined &&
												!near.has(box.table.id)) ||
											(only !== undefined &&
												!box.table.tags?.includes(only))
										}
										key={box.table.id}
										labels={labels}
										onFold={fold}
										onPoint={setPointed}
										onTag={(tag) =>
											setOnly(
												only === tag ? undefined : tag,
											)
										}
										only={only}
										tagColors={shown.tags}
										written={
											written?.table === box.table.id
												? written
												: undefined
										}
									/>
								))}
							</g>
							{/* the relations of the table under the pointer, over whatever table they cross */}
							{above.map((line) => (
								<Relation
									key={line.path}
									line={line}
									flow={flowOf(line)}
									state={stateOf(line)}
								/>
							))}
							{carried && <Guides guides={carried.guides} />}
							{gesture?.kind === 'column' && (
								<line
									className={styles.guide}
									data-tool=''
									x1={boxOf(gesture.id)?.x}
									x2={
										(boxOf(gesture.id)?.x ?? 0) +
										(boxOf(gesture.id)?.width ?? 0)
									}
									y1={gesture.at}
									y2={gesture.at}
								/>
							)}
							{gesture?.kind === 'wire' && wireFrom && (
								<path
									className={styles.wire}
									d={`M ${wireFrom.x} ${wireFrom.y} L ${gesture.to.x} ${gesture.to.y}`}
									data-tool=''
								/>
							)}
							{gesture?.kind === 'area' && (
								<rect
									{...gesture.area}
									className={styles.area}
									data-tool=''
								/>
							)}
							{renaming && renamed && (
								<foreignObject
									data-tool=''
									height={HEADER_HEIGHT - 6}
									width={renamed.width - 32}
									x={renamed.x + 28}
									y={
										renamed.y +
										(renamedRow === undefined ||
										renamedRow < 0
											? 4
											: HEADER_HEIGHT +
												renamedRow * ROW_HEIGHT)
									}
								>
									<input
										aria-label={
											design?.texts.actions.rename
										}
										className={designStyles.rename}
										defaultValue={
											renaming.column ??
											partsOf(renamed.table).name
										}
										onBlur={({ target }) =>
											endRename(target.value)
										}
										onKeyDown={(event) => {
											event.stopPropagation();
											if (event.key === 'Enter')
												event.currentTarget.blur();
											else if (event.key === 'Escape') {
												event.currentTarget.value =
													renaming.column ??
													partsOf(renamed.table).name;
												event.currentTarget.blur();
											}
										}}
										onPointerDown={(event) =>
											event.stopPropagation()
										}
										ref={(input) => {
											// the menu that asked for it gives the keyboard back first
											requestAnimationFrame(() => {
												input?.focus({
													preventScroll: true,
												});
												input?.select();
											});
										}}
										spellCheck={false}
									/>
								</foreignObject>
							)}
						</g>
					</g>
				</svg>
			</div>
			{hasCard && said && (
				<div className={styles.card} data-dbml-card=''>
					<strong className={styles.cardName}>
						{pointed.column
							? `${titleOf(pointed.table)}.${pointed.column.name}`
							: titleOf(pointed.table)}
					</strong>
					{marks.length > 0 && (
						<span className={styles.cardMarks}>
							{marks.join(' · ')}
						</span>
					)}
					{pointed.column?.default !== undefined && (
						<span>
							{labels.tools.default}:{' '}
							<code>{pointed.column.default}</code>
						</span>
					)}
					{tied.map((ref) => (
						<span
							key={`${ref.from.table}.${ref.from.column}>${ref.to.table}.${ref.to.column}`}
						>
							{ref.name ?? `${ref.from.table} → ${ref.to.table}`}
							{ref.isInactive && ` · ${labels.tools.inactive}`}
							{ref.onDelete !== undefined &&
								` · ${labels.tools.onDelete}: ${ref.onDelete}`}
							{ref.onUpdate !== undefined &&
								` · ${labels.tools.onUpdate}: ${ref.onUpdate}`}
						</span>
					))}
					{said.note !== undefined && (
						<span className={styles.cardNote}>{said.note}</span>
					)}
				</div>
			)}
			{schema?.tables.length === 0 && problem === undefined && (
				<div className={styles.empty}>
					<ViewerNote icon='database'>{labels.empty}</ViewerNote>
				</div>
			)}
			{problem !== undefined && (
				<p className={styles.problem} role='alert'>
					{labels.invalid(problem)}
				</p>
			)}
			{!isWhole && shown.tables.length > 1 && (
				<Minimap
					boxes={diagram.tables.map(
						({ height, table, width, x, y }) => ({
							height,
							id: table.id,
							isLit:
								table.id === writtenId ||
								table.id === focused ||
								table.id === match?.table,
							width,
							x,
							y,
						}),
					)}
					follow={follow}
					label={labels.tools.minimap}
					onCentre={centre}
					own={carried?.own ?? diagram}
				/>
			)}
			<SheetPill
				isWhole={isWhole}
				onFit={fit}
				onOwnSize={() => setScale(1)}
				onZoom={zoom}
				scale={scale}
			/>
		</div>
	);

	return (
		<>
			<BarTools>
				<div className={styles.find}>
					<Input
						aria-label={labels.tools.find}
						className={styles.sought}
						onChange={(event) => {
							const next = event.target.value;

							setSought(next);
							showMatch(findInSchema(shown, next), 0);
						}}
						onKeyDown={(event) => {
							if (event.key === 'Enter')
								showMatch(
									matches,
									at + (event.shiftKey ? -1 : 1),
								);
							else if (event.key === 'Escape' && sought !== '')
								setSought('');
							else return;

							event.preventDefault();
						}}
						placeholder={labels.tools.find}
						size='sm'
						type='search'
						value={sought}
					/>
					{sought.trim() !== '' && (
						<>
							<span aria-live='polite' className={styles.count}>
								{labels.tools.findCount(
									matches.length > 0 ? at + 1 : 0,
									matches.length,
								)}
							</span>
							<Tooltip
								content={labels.tools.findPrevious}
								describes={false}
							>
								<Button
									disabled={matches.length === 0}
									icon='chevron-up'
									iconOnly
									onClick={() => showMatch(matches, at - 1)}
									size='sm'
									variant='ghost'
								>
									{labels.tools.findPrevious}
								</Button>
							</Tooltip>
							<Tooltip
								content={labels.tools.findNext}
								describes={false}
							>
								<Button
									disabled={matches.length === 0}
									icon='chevron-down'
									iconOnly
									onClick={() => showMatch(matches, at + 1)}
									size='sm'
									variant='ghost'
								>
									{labels.tools.findNext}
								</Button>
							</Tooltip>
						</>
					)}
					<Tooltip
						content={
							isAllFolded
								? labels.tools.unfoldAll
								: labels.tools.foldAll
						}
						describes={false}
					>
						<Button
							disabled={foldable.length === 0}
							icon={
								isAllFolded
									? 'chevrons-up-down'
									: 'chevrons-down-up'
							}
							iconOnly
							onClick={() =>
								change({
									...layout,
									folded: isAllFolded
										? []
										: foldable.map(({ id }) => id),
								})
							}
							size='sm'
							variant='ghost'
						>
							{isAllFolded
								? labels.tools.unfoldAll
								: labels.tools.foldAll}
						</Button>
					</Tooltip>
					{!design && (
						<Tooltip
							content={labels.tools.reorder}
							describes={false}
						>
							<Button
								disabled={!isMoved}
								icon='refresh'
								iconOnly
								onClick={() => {
									change({ ...layout, tables: {} });
									fit();
								}}
								size='sm'
								variant='ghost'
							>
								{labels.tools.reorder}
							</Button>
						</Tooltip>
					)}
					<Tooltip content={labels.tools.export} describes={false}>
						<Button
							aria-haspopup='menu'
							disabled={shown.tables.length === 0}
							icon='share'
							iconOnly
							onClick={(event) =>
								showMenu(event, exports(), {
									label: labels.tools.export,
								})
							}
							size='sm'
							variant='ghost'
						>
							{labels.tools.export}
						</Button>
					</Tooltip>
				</div>
			</BarTools>
			{design ? (
				<div className={designStyles.design} ref={frame}>
					<DesignBar
						canExport={isExtended}
						canRedo={maker.canRedo}
						canUndo={maker.canUndo}
						isOpen={isPanelOpen}
						onAdd={add}
						onCompare={() => ask('compare')}
						onExport={() => setLeaving(true)}
						onImport={() => ask('import')}
						onOnly={setOnly}
						onRedo={maker.redo}
						onTidy={tidy}
						onToggle={() => setPanelOpen(!isPanelOpen)}
						onUndo={maker.undo}
						only={only}
						tagColors={shown.tags ?? {}}
						tags={tagsOf(shown)}
						texts={design.texts}
					/>
					{viewer}
					{isPanelOpen && (
						<DesignPanel
							edit={edit}
							onArrange={(how) =>
								moveTo(arranged(chosenBoxes, how))
							}
							onSelect={(next) => {
								const box = boxOf(next.ids[0]);

								select(next);
								if (box) reveal(box);
							}}
							schema={shown}
							selection={selection}
							texts={design.texts}
						/>
					)}
					<input
						accept={
							wanted === 'import'
								? '.sql,.ddl,.txt'
								: '.vdbml,.dbml,.sql,.ddl'
						}
						aria-label={
							wanted === 'import'
								? design.texts.import.action
								: design.texts.compare.action
						}
						hidden
						onChange={(event) => void takeFile(event)}
						ref={fileInput}
						type='file'
					/>
					{compared && (
						<CompareDialog
							{...compared}
							onClose={() => setCompared(undefined)}
							onShow={(id) => {
								const box = boxOf(id);

								setCompared(undefined);
								select({ ids: [id] });
								if (box) reveal(box);
							}}
							texts={design.texts}
						/>
					)}
					{isLeaving && (
						<PlainDialog
							name={`${design.name}.dbml`}
							onClose={() => setLeaving(false)}
							onPlain={design.onPlain}
							text={text}
							texts={design.texts}
						/>
					)}
				</div>
			) : (
				viewer
			)}
		</>
	);
};
