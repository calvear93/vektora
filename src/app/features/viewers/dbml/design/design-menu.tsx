import { Icon, type IconName } from '#libs/ui-core';
import { MENU_ICONS } from '../../../menus/menu-icons.ts';
import { type MenuItem } from '../../../menus/menu.model.ts';
import { type BoxKind, type ColumnFlag, type DbmlEdit } from '../dbml.edit.ts';
import {
	type DbColumn,
	type DbGroup,
	type DbRef,
	type DbRefKind,
	type DbSchema,
	type DbTable,
	touches,
} from '../dbml.model.ts';
import { type EditOptions } from './design.hook.ts';
import { type DesignTexts } from './design-texts.ts';
import {
	type Arrange,
	BOX_LOOKS,
	kindOf,
	PALETTE,
	type PaletteName,
	type Selection,
} from './design.model.ts';
import styles from './Design.module.css';

/** What the menus of the designer can do, given by the diagram. */
export interface DesignActions {
	schema: DbSchema;
	texts: DesignTexts;
	add: (kind: BoxKind) => void;
	addColumn: (table: DbTable) => void;
	arrange: (how: Arrange) => void;
	/** Asks for a name, and does something with it. */
	ask: (title: string, done: (name: string) => void) => void;
	duplicate: (table: DbTable) => void;
	edit: (
		edits: DbmlEdit | readonly DbmlEdit[],
		options?: EditOptions,
	) => void;
	fit: () => void;
	remove: () => void;
	rename: (what: { id: string; column?: string }) => void;
	select: (selection: Selection) => void;
	/** Takes the person to where its tags are written. */
	tag: (table: DbTable) => void;
	tidy: () => void;
}

const KINDS = Object.keys(BOX_LOOKS) as BoxKind[];

const REF_KINDS: readonly DbRefKind[] = ['n-1', '1-n', '1-1', 'n-n'];

const line = { type: 'separator' } as const;

const Mark = ({ color, icon }: { color: string; icon: IconName }) => (
	<span className={styles.menuMark} style={{ color }}>
		<Icon name={icon} size='sm' />
	</span>
);

const Dot = ({ color }: { color?: string }) => (
	<span className={styles.dot} style={{ background: color }} />
);

const colors = (
	{ texts }: DesignActions,
	now: string | undefined,
	onChange: (color: string | null) => void,
): MenuItem => ({
	icon: MENU_ICONS.color,
	label: texts.actions.color,
	type: 'submenu',
	items: [
		...(Object.entries(PALETTE) as [PaletteName, string][]).map(
			([name, color]): MenuItem => ({
				checked: now?.toLowerCase() === color,
				id: name,
				label: texts.colors[name],
				leading: <Dot color={color} />,
				onSelect: () => onChange(color),
			}),
		),
		{
			checked: now === undefined,
			id: 'none',
			label: texts.colors.none,
			leading: <Dot />,
			onSelect: () => onChange(null),
		},
	],
});

/**
 * What can be done where there is nothing: put something there.
 *
 * @param actions - what does it
 *
 * @returns the entries
 */
export const groundMenu = ({
	add,
	fit,
	texts,
	tidy,
}: DesignActions): MenuItem[] => [
	...KINDS.map((kind): MenuItem => ({
		id: `add:${kind}`,
		label: texts.kinds[kind],
		leading: <Mark {...BOX_LOOKS[kind]} />,
		onSelect: () => add(kind),
	})),
	line,
	{
		icon: MENU_ICONS.format,
		id: 'tidy',
		label: texts.tidy,
		onSelect: tidy,
	},
	{
		icon: MENU_ICONS.maximize,
		id: 'fit',
		label: texts.actions.showAll,
		onSelect: fit,
	},
];

/** The entries for several boxes at once. */
const severalMenu = (
	actions: DesignActions,
	ids: readonly string[],
): MenuItem[] => {
	const { arrange, edit, texts } = actions;

	return [
		...(
			[
				['left', 'alignLeft', MENU_ICONS.moveToLeft],
				['top', 'alignTop', MENU_ICONS.moveUp],
				['across', 'spreadAcross', MENU_ICONS.split],
				['down', 'spreadDown', MENU_ICONS.splitDown],
			] as const
		).map(([how, name, icon]): MenuItem => ({
			icon,
			id: how,
			label: texts.actions[name],
			onSelect: () => arrange(how),
		})),
		line,
		colors(actions, undefined, (color) =>
			edit({ color, do: 'color', ids }),
		),
	];
};

/** The groups a table can go to, and out of the one it is in. */
const groupMenu = (
	{ ask, edit, schema, texts }: DesignActions,
	ids: readonly string[],
): MenuItem[] => {
	const tables = schema.tables.filter(
		({ id, kind }) => ids.includes(id) && kind === undefined,
	);

	if (tables.length === 0) return [];

	const own = tables.map(({ id }) => id);
	const select = { select: { ids: own } };

	return [
		{
			icon: MENU_ICONS.group,
			label: texts.actions.group,
			type: 'submenu',
			items: [
				...(schema.groups ?? []).map(({ color, name }): MenuItem => ({
					checked: tables.every(({ group }) => group === name),
					id: `group:${name}`,
					label: name,
					leading: <Dot color={color ?? PALETTE.blue} />,
					onSelect: () =>
						edit({ do: 'group', ids: own, name }, select),
				})),
				...(schema.groups?.length ? [line] : []),
				{
					icon: MENU_ICONS.add,
					id: 'new',
					label: texts.actions.newGroup,
					onSelect: () =>
						ask(texts.groupAsk, (name) =>
							edit({ do: 'group', ids: own, name }, select),
						),
				},
				...(tables.some(({ group }) => group !== undefined)
					? [
							{
								icon: MENU_ICONS.takeOut,
								id: 'out',
								label: texts.actions.extract,
								onSelect: () =>
									edit(
										{ do: 'group', ids: own, name: null },
										select,
									),
							} satisfies MenuItem,
						]
					: []),
			],
		},
	];
};

/**
 * What can be done with a box, or with the ones that are chosen with it.
 *
 * @param actions - what does it
 * @param table - the box
 * @param ids - the ones that are chosen
 *
 * @returns the entries
 */
export const boxMenu = (
	actions: DesignActions,
	table: DbTable,
	ids: readonly string[],
): MenuItem[] => {
	const { addColumn, duplicate, edit, remove, rename, schema, tag, texts } =
		actions;
	const kind = kindOf(table);
	const isAlone = ids.length < 2;
	const refs = schema.refs.filter(
		(ref) => !ref.isSoft && touches(ref, table.id),
	);
	const hasUses = (table.uses ?? []).length > 0;
	const isFlowing =
		refs.every(({ isAnimated }) => isAnimated) &&
		(!hasUses || table.isAnimated === true);

	return [
		...(isAlone
			? ([
					{
						icon: MENU_ICONS.rename,
						id: 'rename',
						label: texts.actions.rename,
						onSelect: () => rename({ id: table.id }),
						hint: 'F2',
					},
					...(kind === 'note' || kind === 'sequence'
						? []
						: [
								{
									icon: MENU_ICONS.add,
									id: 'column',
									label:
										kind === 'enum'
											? texts.actions.addValue
											: kind === 'function' ||
												  kind === 'procedure'
												? texts.actions.addParameter
												: texts.actions.addColumn,
									onSelect: () => addColumn(table),
								},
							]),
					{
						icon: MENU_ICONS.duplicate,
						id: 'duplicate',
						label: texts.actions.duplicate,
						onSelect: () => duplicate(table),
						hint: 'Ctrl+D',
					},
					...(kind === 'enum'
						? []
						: [
								colors(actions, table.color, (color) =>
									edit({
										color,
										do: 'color',
										ids: [table.id],
									}),
								),
							]),
					...(kind === 'enum' || kind === 'note'
						? []
						: [
								{
									icon: MENU_ICONS.bookmark,
									id: 'tag',
									label: texts.actions.tag,
									onSelect: () => tag(table),
								},
							]),
					...(refs.length > 0 || hasUses
						? [
								{
									icon: MENU_ICONS.fast,
									id: 'animate',
									label: isFlowing
										? texts.actions.noAnimate
										: texts.actions.animateAll,
									onSelect: () =>
										edit(
											[
												...refs.map(
													(ref): DbmlEdit => ({
														do: 'ref.set',
														key: 'animate',
														ref,
														value: isFlowing
															? null
															: 'true',
													}),
												),
												...(hasUses
													? [
															{
																do: 'animate',
																id: table.id,
																isOn: !isFlowing,
															} satisfies DbmlEdit,
														]
													: []),
											],
											{ select: { ids: [table.id] } },
										),
								},
							]
						: []),
				] satisfies MenuItem[])
			: severalMenu(actions, ids)),
		...groupMenu(actions, isAlone ? [table.id] : ids),
		line,
		{
			icon: MENU_ICONS.remove,
			id: 'remove',
			label: texts.actions.remove,
			onSelect: remove,
			hint: 'Del',
			tone: 'danger',
		},
	];
};

/**
 * What can be done with a column of a box.
 *
 * @param actions - what does it
 * @param table - the box
 * @param column - the column
 *
 * @returns the entries
 */
export const columnMenu = (
	{ addColumn, edit, remove, rename, texts }: DesignActions,
	table: DbTable,
	column: DbColumn,
): MenuItem[] => {
	const own = { column: column.name, id: table.id };
	const flag = (
		name: ColumnFlag,
		isOn: boolean,
		icon: IconName,
		off?: string,
	): MenuItem => ({
		icon,
		id: name,
		label: (isOn && off) || texts.fields.flags[name],
		...(off === undefined && { checked: isOn }),
		onSelect: () =>
			edit(
				{ ...own, do: 'column.flag', flag: name, isOn: !isOn },
				{ select: { column: column.name, ids: [table.id] } },
			),
	});

	return [
		...(table.kind === undefined
			? [
					flag('pk', column.isPrimary, MENU_ICONS.access),
					flag(
						'not null',
						column.isNotNull,
						MENU_ICONS.markResolved,
						texts.actions.nullable,
					),
					flag(
						'unique',
						column.isUnique,
						MENU_ICONS.star,
						texts.actions.repeated,
					),
					line,
				]
			: []),
		...(column.isField || column.direction === 'returns'
			? []
			: ([
					{
						icon: MENU_ICONS.rename,
						id: 'rename',
						label: texts.actions.rename,
						onSelect: () =>
							rename({ column: column.name, id: table.id }),
						hint: 'F2',
					},
				] satisfies MenuItem[])),
		...(table.kind === 'sequence'
			? []
			: ([
					{
						icon: MENU_ICONS.add,
						id: 'column',
						label:
							table.kind === 'enum'
								? texts.actions.addValue
								: table.kind === 'function' ||
									  table.kind === 'procedure'
									? texts.actions.addParameter
									: texts.actions.addColumn,
						onSelect: () => addColumn(table),
					},
				] satisfies MenuItem[])),
		{
			icon: MENU_ICONS.remove,
			id: 'remove',
			label: texts.actions.removeColumn,
			onSelect: remove,
			hint: 'Del',
			tone: 'danger',
		},
	];
};

/**
 * What can be done with a relation.
 *
 * @param actions - what does it
 * @param reference - the relation
 *
 * @returns the entries
 */
export const refMenu = (
	actions: DesignActions,
	reference: DbRef,
): MenuItem[] => {
	const { edit, remove, texts } = actions;
	const animate: MenuItem = {
		icon: MENU_ICONS.fast,
		id: 'animate',
		label: reference.isAnimated
			? texts.actions.noAnimate
			: texts.actions.animate,
		onSelect: () =>
			edit(
				reference.isUse
					? {
							do: 'animate',
							id: reference.from.table,
							isOn: !reference.isAnimated,
						}
					: {
							do: 'ref.set',
							key: 'animate',
							ref: reference,
							value: reference.isAnimated ? null : 'true',
						},
			),
	};

	if (reference.isSoft) return reference.isUse ? [animate] : [];

	return [
		animate,
		{
			icon: MENU_ICONS.mix,
			label: texts.actions.cardinality,
			type: 'submenu',
			items: REF_KINDS.map((kind) => ({
				checked: reference.kind === kind,
				icon: MENU_ICONS.connect,
				id: kind,
				label: texts.cardinalities[kind],
				onSelect: () => edit({ do: 'ref.kind', kind, ref: reference }),
			})),
		},
		colors(actions, reference.color, (value) =>
			edit({ do: 'ref.set', key: 'color', ref: reference, value }),
		),
		line,
		{
			icon: MENU_ICONS.remove,
			id: 'remove',
			label: texts.actions.removeRef,
			onSelect: remove,
			hint: 'Del',
			tone: 'danger',
		},
	];
};

/**
 * What can be done with a group of tables, from its name.
 *
 * @param actions - what does it
 * @param group - the group
 *
 * @returns the entries
 */
export const zoneMenu = (
	actions: DesignActions,
	{ color, name }: DbGroup,
): MenuItem[] => {
	const { ask, edit, texts } = actions;

	return [
		{
			icon: MENU_ICONS.rename,
			id: 'rename',
			label: texts.actions.rename,
			onSelect: () =>
				ask(texts.groupAsk, (to) =>
					edit({ do: 'group.rename', name, to }),
				),
		},
		colors(actions, color, (next) =>
			edit({ color: next, do: 'group.color', name }),
		),
		line,
		{
			icon: MENU_ICONS.ungroup,
			id: 'ungroup',
			label: texts.actions.ungroup,
			onSelect: () => edit({ do: 'group.remove', name }),
		},
	];
};
