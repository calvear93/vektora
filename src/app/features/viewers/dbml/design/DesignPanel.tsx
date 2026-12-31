import {
	Button,
	Checkbox,
	Icon,
	Input,
	Select,
	TagsInput,
	Textarea,
} from '#libs/ui-core';
import { type ReactNode, useId, useState } from 'react';
import { type ColumnFlag, type DbmlEdit } from '../dbml.edit.ts';
import {
	type DbColumn,
	type DbRef,
	type DbRefKind,
	type DbSchema,
	type DbTable,
	titleOf,
} from '../dbml.model.ts';
import { VDBML_KINDS } from '../vdbml.model.ts';
import { type DesignTexts } from './design-texts.ts';
import {
	type Arrange,
	BOX_LOOKS,
	freeName,
	kindOf,
	PALETTE,
	type PaletteName,
	partsOf,
	refKey,
	type Selection,
} from './design.model.ts';
import { type EditOptions } from './design.hook.ts';
import styles from './Design.module.css';

const HEX = /^#[\da-f]{6}$/iu;

/** What is written in a field goes to the text once it is left, or with Enter. */
const useWritten = (value: string, onWrite: (value: string) => void) => {
	const [typed, setTyped] = useState({ from: value, text: value });
	const text = typed.from === value ? typed.text : value;
	const write = () => {
		if (text !== value) onWrite(text);
		// one that is refused goes back to what it was
		setTyped({ from: value, text: value });
	};

	return {
		value: text,
		onBlur: write,
		onChange: ({ target }: { target: { value: string } }) =>
			setTyped({ from: value, text: target.value }),
		write,
	};
};

const TextField = ({
	hint,
	label,
	onWrite,
	options,
	value,
}: {
	hint?: string;
	label: string;
	onWrite: (value: string) => void;
	/** What is offered as it is written. */
	options?: readonly string[];
	value: string;
}) => {
	const id = useId();
	const { write, ...field } = useWritten(value, onWrite);

	return (
		<div className={styles.field}>
			<label htmlFor={id}>{label}</label>
			<Input
				{...field}
				id={id}
				list={options && options.length > 0 ? `${id}-list` : undefined}
				onKeyDown={(event) => {
					if (event.key === 'Enter') write();
				}}
				size='sm'
				spellCheck={false}
				title={hint}
			/>
			{options && options.length > 0 && (
				<datalist id={`${id}-list`}>
					{options.map((option) => (
						<option key={option} value={option} />
					))}
				</datalist>
			)}
		</div>
	);
};

const LongField = ({
	isCode,
	label,
	onWrite,
	value,
}: {
	isCode?: boolean;
	label: string;
	onWrite: (value: string) => void;
	value: string;
}) => {
	const id = useId();
	const { write, ...field } = useWritten(value, onWrite);

	return (
		<div className={styles.field}>
			<label htmlFor={id}>{label}</label>
			<Textarea
				{...field}
				className={isCode ? styles.code : undefined}
				id={id}
				onKeyDown={(event) => {
					if (event.key === 'Enter' && event.ctrlKey) write();
				}}
				rows={isCode ? 8 : 3}
				size='sm'
				spellCheck={!isCode}
			/>
		</div>
	);
};

const Colors = ({
	onChange,
	texts,
	value,
}: {
	onChange: (color: string | null) => void;
	texts: DesignTexts;
	value: string | undefined;
}) => {
	const chosen = value?.toLowerCase();
	const isOwn =
		chosen !== undefined &&
		!(Object.values(PALETTE) as string[]).includes(chosen);

	return (
		<fieldset className={styles.colors}>
			<legend>{texts.actions.color}</legend>
			{(Object.entries(PALETTE) as [PaletteName, string][]).map(
				([name, color]) => (
					<button
						aria-label={texts.colors[name]}
						aria-pressed={chosen === color}
						className={styles.color}
						key={name}
						onClick={() => onChange(color)}
						style={{ background: color }}
						title={texts.colors[name]}
						type='button'
					/>
				),
			)}
			<input
				aria-label={texts.actions.color}
				className={styles.color}
				data-own={isOwn || undefined}
				// told once it is chosen, and not for each it goes past
				key={chosen}
				onBlur={({ target }) => {
					if (target.value !== (chosen ?? '#808080'))
						onChange(target.value);
				}}
				defaultValue={
					chosen !== undefined && HEX.test(chosen)
						? chosen
						: '#808080'
				}
				type='color'
			/>
			<button
				aria-label={texts.colors.none}
				aria-pressed={chosen === undefined}
				className={styles.color}
				onClick={() => onChange(null)}
				title={texts.colors.none}
				type='button'
			>
				<Icon name='close' />
			</button>
		</fieldset>
	);
};

const FLAGS: readonly ColumnFlag[] = ['pk', 'not null', 'unique', 'increment'];

const hasFlag = (column: DbColumn, flag: ColumnFlag) =>
	({
		increment: column.isIncrement === true,
		'not null': column.isNotNull,
		pk: column.isPrimary,
		unique: column.isUnique,
	})[flag];

/** The types that are offered, after the ones of the diagram. */
const TYPES = [
	'bigint',
	'boolean',
	'date',
	'decimal(12,2)',
	'int',
	'json',
	'text',
	'timestamp',
	'uuid',
	'varchar(255)',
];

export interface DesignPanelProps {
	edit: (
		edits: DbmlEdit | readonly DbmlEdit[],
		options?: EditOptions,
	) => void;
	schema: DbSchema;
	selection: Selection;
	texts: DesignTexts;
	onArrange: (how: Arrange) => void;
	onSelect: (selection: Selection) => void;
}

type PartProps = Pick<DesignPanelProps, 'edit' | 'schema' | 'texts'>;

const ColumnPart = ({
	box,
	column,
	edit,
	onSelect,
	schema,
	texts,
}: {
	box: DbTable;
	column: DbColumn;
	onSelect: DesignPanelProps['onSelect'];
} & PartProps) => {
	const own = { column: column.name, id: box.id };
	const isTable = box.kind === undefined;
	const hasName = !column.isField && column.direction !== 'returns';
	const types = [
		...schema.tables
			.filter(({ kind }) => kind === 'enum' || kind === 'type')
			.map(({ name }) => name),
		...TYPES,
	];

	return (
		<>
			<p className={styles.what}>{texts.ofColumn(titleOf(box))}</p>
			<h3 className={styles.title}>{column.name}</h3>
			{hasName && (
				<TextField
					label={
						box.kind === 'trigger'
							? texts.fields.when
							: texts.fields.column
					}
					onWrite={(name) =>
						edit(
							{ ...own, do: 'column.rename', name },
							{
								select: { column: name.trim(), ids: [box.id] },
							},
						)
					}
					value={column.name}
				/>
			)}
			{box.kind !== 'enum' && box.kind !== 'trigger' && (
				<TextField
					label={texts.fields.type}
					onWrite={(type) =>
						edit({ ...own, do: 'column.type', type })
					}
					options={types}
					value={column.type}
				/>
			)}
			{isTable &&
				FLAGS.map((flag) => (
					<Checkbox
						checked={hasFlag(column, flag)}
						key={flag}
						onChange={({ target }) =>
							edit({
								...own,
								do: 'column.flag',
								flag,
								isOn: target.checked,
							})
						}
						size='sm'
					>
						{texts.fields.flags[flag]}
					</Checkbox>
				))}
			{isTable && (
				<TextField
					label={texts.fields.default}
					onWrite={(value) =>
						edit({
							...own,
							do: 'column.set',
							key: 'default',
							value,
						})
					}
					value={column.default ?? ''}
				/>
			)}
			{box.kind !== 'trigger' && hasName && (
				<LongField
					label={texts.fields.note}
					onWrite={(value) =>
						edit({ ...own, do: 'column.set', key: 'note', value })
					}
					value={column.note ?? ''}
				/>
			)}
			<Button
				icon='trash'
				onClick={() =>
					edit(
						{ ...own, do: 'column.remove' },
						{ said: texts.removed, select: { ids: [box.id] } },
					)
				}
				size='sm'
				variant='ghost'
			>
				{texts.actions.removeColumn}
			</Button>
			<Button
				icon='arrow-left'
				onClick={() => onSelect({ ids: [box.id] })}
				size='sm'
				variant='ghost'
			>
				{titleOf(box)}
			</Button>
		</>
	);
};

const BoxPart = ({
	box,
	edit,
	onSelect,
	schema,
	texts,
}: { box: DbTable; onSelect: DesignPanelProps['onSelect'] } & PartProps) => {
	const kind = kindOf(box);
	const { name, schema: space } = partsOf(box);
	const isOwn = (VDBML_KINDS as readonly string[]).includes(kind);
	const hasBody = isOwn && kind !== 'type' && kind !== 'sequence';
	const isRoutine = kind === 'function' || kind === 'procedure';
	const others = schema.tables.filter(
		({ id, kind: one }) =>
			id !== box.id && one !== 'note' && one !== 'enum',
	);

	return (
		<>
			<p className={styles.what}>
				{texts.kinds[kind]}
				{isOwn && ` · ${texts.onlyOwn}`}
			</p>
			<h3 className={styles.title}>{titleOf(box)}</h3>
			<TextField
				label={texts.fields.name}
				onWrite={(next) =>
					edit({ do: 'rename', id: box.id, name: next })
				}
				value={name}
			/>
			{kind !== 'note' && (
				<TextField
					label={texts.fields.schema}
					onWrite={(next) =>
						edit({ do: 'rename', id: box.id, name, schema: next })
					}
					options={[
						...new Set(
							schema.tables
								.map((one) => partsOf(one).schema)
								.filter((one) => one !== ''),
						),
					]}
					value={space}
				/>
			)}
			{/* DBML gives an enum neither a colour nor tags */}
			{kind !== 'enum' && (
				<Colors
					onChange={(color) =>
						edit({ color, do: 'color', ids: [box.id] })
					}
					texts={texts}
					value={box.color}
				/>
			)}
			{kind !== 'enum' && kind !== 'note' && (
				<div className={styles.field} data-design-tags=''>
					<span>{texts.fields.tags}</span>
					<TagsInput
						aria-label={texts.fields.tags}
						onValueChange={(tags) =>
							edit({ do: 'tags', id: box.id, tags })
						}
						size='sm'
						value={box.tags ?? []}
					/>
				</div>
			)}
			<LongField
				label={kind === 'note' ? texts.fields.text : texts.fields.note}
				onWrite={(text) => edit({ do: 'note', id: box.id, text })}
				value={box.note ?? ''}
			/>
			{hasBody && (
				<>
					<TextField
						hint={texts.fields.usesHint}
						label={texts.fields.uses}
						onWrite={(names) =>
							edit({
								do: 'uses',
								id: box.id,
								names: names
									.split(',')
									.map((one) => one.trim())
									.filter((one) => one !== ''),
							})
						}
						options={others.map(titleOf)}
						value={(box.uses ?? []).join(', ')}
					/>
					<LongField
						isCode
						label={texts.fields.body}
						onWrite={(text) =>
							edit({ do: 'body', id: box.id, text })
						}
						value={box.body ?? ''}
					/>
				</>
			)}
			{kind !== 'note' && box.columns.length > 0 && (
				<ul className={styles.list}>
					{box.columns.map((column) => (
						<li key={column.name}>
							<button
								onClick={() =>
									onSelect({
										column: column.name,
										ids: [box.id],
									})
								}
								type='button'
							>
								{column.name}
								<small>{column.type}</small>
							</button>
						</li>
					))}
				</ul>
			)}
			{kind !== 'note' && kind !== 'sequence' && (
				<Button
					icon='plus'
					onClick={() => {
						const column = freeName(
							kind === 'enum'
								? texts.names.value
								: texts.names.column,
							(one) =>
								box.columns.some((own) => own.name === one),
						);

						edit(
							{ column, do: 'column.add', id: box.id },
							{ select: { column, ids: [box.id] } },
						);
					}}
					size='sm'
					variant='outlined'
				>
					{isRoutine
						? texts.actions.addParameter
						: kind === 'enum'
							? texts.actions.addValue
							: texts.actions.addColumn}
				</Button>
			)}
		</>
	);
};

const KINDS: readonly DbRefKind[] = ['n-1', '1-n', '1-1', 'n-n'];

const RefPart = ({
	edit,
	reference,
	schema,
	texts,
}: { reference: DbRef } & PartProps) => {
	const id = useId();
	const nameOf = (end: { table: string }) =>
		schema.tables
			.filter((table) => table.id === end.table)
			.map(titleOf)
			.join('');
	const from = nameOf(reference.from);
	const to = nameOf(reference.to);
	const owner = reference.isUse ? reference.from.table : undefined;
	const animate = (isOn: boolean) =>
		edit(
			owner === undefined
				? {
						do: 'ref.set',
						key: 'animate',
						ref: reference,
						value: isOn ? 'true' : null,
					}
				: { do: 'animate', id: owner, isOn },
		);
	const actions = Object.entries(texts.deletes).map(([value, label]) => ({
		label,
		value,
	}));

	return (
		<>
			<p className={styles.what}>
				{reference.isSoft ? texts.use : texts.relation}
			</p>
			<h3 className={styles.title}>
				{from}
				{reference.from.column && `.${reference.from.column}`} → {to}
				{reference.to.column && `.${reference.to.column}`}
			</h3>
			{!reference.isSoft && (
				<>
					<div className={styles.field}>
						<label htmlFor={`${id}-kind`}>
							{texts.actions.cardinality}
						</label>
						<Select
							id={`${id}-kind`}
							onChange={({ target }) =>
								edit({
									do: 'ref.kind',
									kind: target.value as DbRefKind,
									ref: reference,
								})
							}
							options={KINDS.map((kind) => ({
								label: texts.cardinalities[kind],
								value: kind,
							}))}
							size='sm'
							value={reference.kind}
						/>
					</div>
					{(['delete', 'update'] as const).map((key) => (
						<div className={styles.field} key={key}>
							<label htmlFor={`${id}-${key}`}>
								{key === 'delete'
									? texts.fields.onDelete
									: texts.fields.onUpdate}
							</label>
							<Select
								id={`${id}-${key}`}
								onChange={({ target }) =>
									edit({
										do: 'ref.set',
										key,
										ref: reference,
										value:
											target.value === ''
												? null
												: target.value,
									})
								}
								options={actions}
								size='sm'
								value={
									(key === 'delete'
										? reference.onDelete
										: reference.onUpdate) ?? ''
								}
							/>
						</div>
					))}
					<Colors
						onChange={(value) =>
							edit({
								do: 'ref.set',
								key: 'color',
								ref: reference,
								value,
							})
						}
						texts={texts}
						value={reference.color}
					/>
				</>
			)}
			{(!reference.isSoft || owner !== undefined) && (
				<Checkbox
					checked={reference.isAnimated === true}
					onChange={({ target }) => animate(target.checked)}
					size='sm'
				>
					{texts.actions.animate}
				</Checkbox>
			)}
			{!reference.isSoft && (
				<Button
					icon='trash'
					onClick={() =>
						edit(
							{ do: 'ref.remove', ref: reference },
							{ said: texts.removed, select: { ids: [] } },
						)
					}
					size='sm'
					variant='ghost'
				>
					{texts.actions.removeRef}
				</Button>
			)}
		</>
	);
};

/** All there is, by name: what the drawing has is reached from the keyboard too. */
const Everything = ({
	onSelect,
	schema,
	texts,
}: Pick<DesignPanelProps, 'onSelect' | 'schema' | 'texts'>) => (
	<>
		<h3 className={styles.title}>{texts.elements}</h3>
		<p className={styles.what}>
			{texts.count(
				schema.tables.length,
				schema.refs.filter(({ isSoft }) => !isSoft).length,
			)}
		</p>
		<ul className={styles.list}>
			{schema.tables.map((table) => {
				const look = BOX_LOOKS[kindOf(table)];

				return (
					<li key={table.id}>
						<button
							onClick={() => onSelect({ ids: [table.id] })}
							type='button'
						>
							<span
								className={styles.mark}
								style={{ color: table.color ?? look.color }}
							>
								<Icon name={look.icon} />
							</span>
							{titleOf(table)}
						</button>
					</li>
				);
			})}
		</ul>
	</>
);

const Several = ({
	edit,
	ids,
	onArrange,
	schema,
	texts,
}: { ids: readonly string[] } & PartProps &
	Pick<DesignPanelProps, 'onArrange'>) => (
	<>
		<h3 className={styles.title}>{texts.several(ids.length)}</h3>
		<Colors
			onChange={(color) => edit({ color, do: 'color', ids })}
			texts={texts}
			value={schema.tables.find(({ id }) => id === ids[0])?.color}
		/>
		{(
			[
				['left', 'alignLeft'],
				['top', 'alignTop'],
				['across', 'spreadAcross'],
				['down', 'spreadDown'],
			] as const
		).map(([how, name]) => (
			<Button
				key={how}
				onClick={() => onArrange(how)}
				size='sm'
				variant='outlined'
			>
				{texts.actions[name]}
			</Button>
		))}
	</>
);

/**
 * What is chosen on a diagram, with all it has: what is written here is written in the
 * text.
 *
 * @param props - design panel props
 *
 * @returns design panel
 */
export const DesignPanel = ({
	onArrange,
	onSelect,
	selection: { column, ids, ref },
	...props
}: DesignPanelProps) => {
	const { schema, texts } = props;
	const [id = ''] = ids;
	const box =
		ids.length === 1
			? schema.tables.find((table) => table.id === id)
			: undefined;
	const own = box?.columns.find(({ name }) => name === column);
	const reference =
		ref === undefined
			? undefined
			: schema.refs.find((one) => refKey(one) === ref);
	let part: ReactNode = (
		<Everything onSelect={onSelect} schema={schema} texts={texts} />
	);

	if (reference)
		part = <RefPart {...props} key={ref} reference={reference} />;
	else if (ids.length > 1)
		part = <Several {...props} ids={ids} onArrange={onArrange} />;
	else if (box && own)
		part = (
			<ColumnPart
				{...props}
				box={box}
				column={own}
				key={`${id}\n${own.name}`}
				onSelect={onSelect}
			/>
		);
	else if (box)
		part = <BoxPart {...props} box={box} key={id} onSelect={onSelect} />;

	return (
		<aside
			aria-label={texts.properties}
			className={styles.panel}
			data-design-panel=''
		>
			{part}
		</aside>
	);
};
