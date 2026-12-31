import { Icon } from '#libs/ui-core';
import {
	BOX_LOOKS,
	type Guide,
	kindOf,
	partsOf,
	refKey,
} from './design/design.model.ts';
import { type DbmlDiagramProps } from './DbmlDiagram.tsx';
import {
	type DbColumn,
	type DbTable,
	flagsOf,
	type GroupZone,
	HEADER_HEIGHT,
	NOTE_LINE,
	type RefLine,
	ROW_HEIGHT,
	TAGS_HEIGHT,
	type TableBox,
	tagWidth,
	titleOf,
} from './dbml.model.ts';
import styles from './DbmlDiagram.module.css';

/** How round the corners of a table are. */
const RADIUS = 10;

const colored = (name: string, color: string | undefined) =>
	color === undefined
		? undefined
		: ({ [name]: color } as React.CSSProperties);

// the header of a table: round above, as its box is, and straight where the rows begin
const headPath = (width: number, isAlone: boolean) =>
	isAlone
		? `M 0 ${RADIUS} Q 0 0 ${RADIUS} 0 H ${width - RADIUS} Q ${width} 0 ${width} ${RADIUS} V ${HEADER_HEIGHT - RADIUS} Q ${width} ${HEADER_HEIGHT} ${width - RADIUS} ${HEADER_HEIGHT} H ${RADIUS} Q 0 ${HEADER_HEIGHT} 0 ${HEADER_HEIGHT - RADIUS} Z`
		: [
				`M 0 ${HEADER_HEIGHT}`,
				`V ${RADIUS}`,
				`Q 0 0 ${RADIUS} 0`,
				`H ${width - RADIUS}`,
				`Q ${width} 0 ${width} ${RADIUS}`,
				`V ${HEADER_HEIGHT} Z`,
			].join(' ');

/** The band of its colour, over its head. */
const bandPath = (width: number) =>
	`M 0 ${RADIUS} Q 0 0 ${RADIUS} 0 H ${width - RADIUS} Q ${width} 0 ${width} ${RADIUS} Q ${width} 3 ${width - RADIUS} 3 H ${RADIUS} Q 0 3 0 ${RADIUS} Z`;

const KeyMark = () => (
	<g className={styles.key}>
		<circle cx={14} cy={ROW_HEIGHT / 2} r={2.75} />
		<path
			d={`M 16.75 ${ROW_HEIGHT / 2} H 24 M 21 ${ROW_HEIGHT / 2} v 3 M 24 ${ROW_HEIGHT / 2} v 2.5`}
		/>
	</g>
);

// a column that points at another table: two links of a chain
const LinkMark = () => (
	<g className={styles.link}>
		<rect height={5} rx={2.5} width={8} x={9} y={ROW_HEIGHT / 2 - 2.5} />
		<rect height={5} rx={2.5} width={8} x={15} y={ROW_HEIGHT / 2 - 2.5} />
	</g>
);

/** What of the diagram the pointer is on, said in the card at its corner. */
export interface Pointed {
	table: DbTable;
	column?: DbColumn;
}

export interface TableProps {
	box: TableBox;
	/** What a relation that is being drawn would end at. */
	aimed?: { column?: string };
	/** The column that is chosen. */
	column?: string;
	found?: { column?: string };
	/** Whether a relation can be drawn from its columns. */
	hasPorts: boolean;
	isActive: boolean;
	/** Whether the cursor of the text is in it, and on what column. */
	written?: { column?: string };
	isChosen: boolean;
	isDim: boolean;
	labels: DbmlDiagramProps['labels'];
	/** The tag that is shown alone. */
	only?: string;
	tagColors?: Record<string, string>;
	onFold: (id: string) => void;
	onPoint: (pointed: Pointed | undefined) => void;
	onTag: (tag: string) => void;
}

const Tags = ({
	at,
	colors,
	onTag,
	only,
	tags,
}: {
	at: number;
	colors: Record<string, string> | undefined;
	only: string | undefined;
	tags: readonly string[];
	onTag: (tag: string) => void;
}) => {
	const widths = tags.map(tagWidth);

	return (
		<g transform={`translate(10 ${at})`}>
			<line
				className={styles.rule}
				x1={-10}
				x2={widths.reduce((sum, one) => sum + one + 4, -4)}
			/>
			{tags.map((tag, index) => (
				<g
					className={styles.tag}
					data-on={only === tag || undefined}
					data-tag={tag}
					key={tag}
					onClick={(event) => {
						event.stopPropagation();
						onTag(tag);
					}}
					onDoubleClick={(event) => event.stopPropagation()}
					onPointerDown={(event) => event.stopPropagation()}
					style={colored('--tag-color', colors?.[tag])}
					transform={`translate(${widths.slice(0, index).reduce((sum, one) => sum + one + 4, 0)} 5)`}
				>
					<rect height={18} rx={9} width={widths[index]} />
					<text x={(widths[index] ?? 0) / 2} y={9}>
						{tag}
					</text>
				</g>
			))}
		</g>
	);
};

/** A box of the diagram: a table, an enum, a note or a routine. */
export const Table = ({
	aimed,
	box: { height, isFolded, lines, table, width, x, y },
	column: chosenColumn,
	found,
	hasPorts,
	isActive,
	isChosen,
	isDim,
	labels,
	onFold,
	onPoint,
	onTag,
	only,
	tagColors,
	written,
}: TableProps) => {
	const look = BOX_LOOKS[kindOf(table)];
	const { name, schema } = partsOf(table);
	const isRoutine = table.columns.some(
		({ direction }) => direction !== undefined,
	);

	return (
		<g
			className={styles.table}
			data-active={isActive || undefined}
			data-aimed={aimed && aimed.column === undefined ? '' : undefined}
			data-chosen={isChosen || undefined}
			data-dim={isDim || undefined}
			data-found={found && found.column === undefined ? '' : undefined}
			data-kind={table.kind}
			data-table={table.id}
			data-written={written ? '' : undefined}
			onPointerEnter={() => onPoint({ table })}
			onPointerLeave={() => onPoint(undefined)}
			style={colored('--kind-color', table.color ?? look.color)}
			transform={`translate(${x} ${y})`}
		>
			<rect
				className={styles.box}
				height={height}
				rx={RADIUS}
				width={width}
			/>
			<path
				className={styles.head}
				d={headPath(width, isFolded === true)}
			/>
			<path className={styles.band} d={bandPath(width)} />
			<g className={styles.icon} transform='translate(10 9)'>
				<title>
					{table.kind === undefined
						? undefined
						: labels.tools.kinds[table.kind]}
				</title>
				<Icon height={15} name={look.icon} width={15} />
			</g>
			<text className={styles.name} x={32} y={HEADER_HEIGHT / 2 + 1}>
				{schema !== '' && (
					<tspan className={styles.space}>{schema}.</tspan>
				)}
				{name}
				{table.alias !== undefined && (
					<tspan className={styles.alias}> {table.alias}</tspan>
				)}
			</text>
			{table.kind !== 'note' && (
				<g
					aria-expanded={!isFolded}
					aria-label={
						isFolded
							? labels.tools.unfold(titleOf(table))
							: labels.tools.fold(titleOf(table))
					}
					className={styles.fold}
					data-fold=''
					onClick={(event) => {
						event.stopPropagation();
						onFold(table.id);
					}}
					onDoubleClick={(event) => event.stopPropagation()}
					onKeyDown={(event) => {
						if (event.key !== 'Enter' && event.key !== ' ') return;

						event.preventDefault();
						event.stopPropagation();
						onFold(table.id);
					}}
					onPointerDown={(event) => event.stopPropagation()}
					role='button'
					tabIndex={0}
					transform={`translate(${width - 26} ${HEADER_HEIGHT / 2 - 9})`}
				>
					<rect height={20} rx={5} width={20} />
					<path
						d={
							isFolded
								? 'M 8 6 L 12 10 L 8 14'
								: 'M 6 8 L 10 12 L 14 8'
						}
					/>
				</g>
			)}
			{!isFolded &&
				lines?.map((line, index) => (
					<text
						className={styles.noteLine}
						// the lines of a note, always in the same order
						key={index}
						x={12}
						y={HEADER_HEIGHT + 6 + (index + 0.5) * NOTE_LINE}
					>
						{line}
					</text>
				))}
			{!isFolded &&
				table.columns.map((column, index) => {
					const flags = flagsOf(column);
					const isGiven = column.direction === 'returns';

					return (
						<g
							className={styles.row}
							data-aimed={
								aimed?.column === column.name ? '' : undefined
							}
							data-chosen={
								chosenColumn === column.name || undefined
							}
							data-column={column.name}
							data-found={
								found?.column === column.name ? '' : undefined
							}
							data-written={
								written?.column === column.name ? '' : undefined
							}
							key={column.name}
							onPointerEnter={() => onPoint({ column, table })}
							onPointerLeave={() => onPoint({ table })}
							transform={`translate(0 ${HEADER_HEIGHT + index * ROW_HEIGHT})`}
						>
							<rect
								className={styles.rowBack}
								height={ROW_HEIGHT}
								width={width}
							/>
							<line className={styles.rule} x2={width} />
							{column.isPrimary && <KeyMark />}
							{!column.isPrimary && column.isForeign && (
								<LinkMark />
							)}
							{column.direction !== undefined && !isGiven && (
								<text
									className={styles.way}
									x={8}
									y={ROW_HEIGHT / 2}
								>
									{column.direction}
								</text>
							)}
							<text
								className={isGiven ? styles.way : styles.column}
								data-primary={column.isPrimary || undefined}
								x={
									(table.kind === undefined || isRoutine) &&
									!isGiven
										? 32
										: isGiven
											? 8
											: 12
								}
								y={ROW_HEIGHT / 2}
							>
								{column.name}
							</text>
							<text
								className={styles.type}
								x={width - 12}
								y={ROW_HEIGHT / 2}
							>
								{column.type}
								{flags !== '' && (
									<tspan className={styles.flags} dx={8}>
										{flags}
									</tspan>
								)}
							</text>
						</g>
					);
				})}
			{!isFolded && table.tags && table.tags.length > 0 && (
				<Tags
					at={height - TAGS_HEIGHT}
					colors={tagColors}
					onTag={onTag}
					only={only}
					tags={table.tags}
				/>
			)}
			<rect
				className={styles.outline}
				height={height}
				rx={RADIUS}
				width={width}
			/>
			{hasPorts &&
				!isFolded &&
				table.kind === undefined &&
				table.columns.map(({ name: own }, index) => (
					<circle
						className={styles.port}
						cx={width}
						cy={HEADER_HEIGHT + index * ROW_HEIGHT + ROW_HEIGHT / 2}
						data-port={own}
						data-tool=''
						key={own}
						r={5}
					/>
				))}
		</g>
	);
};

/** The line from a column to the one it is of. */
export const Relation = ({
	flow,
	line: { feet, path, ref },
	state,
}: {
	line: RefLine;
	state: 'active' | 'chosen' | 'dim' | undefined;
	/** Whether it is seen to flow; it says so and stays still when less motion is asked. */
	flow?: 'moving' | 'still';
}) => (
	<g
		className={styles.relation}
		data-flow={flow}
		data-inactive={ref.isInactive || undefined}
		data-soft={ref.isSoft || undefined}
		data-state={state}
		style={colored('--ref-color', ref.color)}
	>
		<path className={styles.curve} d={path} />
		{!ref.isSoft &&
			feet.map((foot, index) => (
				// the two ends of a relation, always in the same order
				<g data-foot='' key={index}>
					<path className={styles.foot} d={foot.path} />
					{foot.ring && (
						<circle
							className={styles.ring}
							cx={foot.ring.x}
							cy={foot.ring.y}
							r={3}
						/>
					)}
				</g>
			))}
	</g>
);

/** What of a relation takes the pointer: wider than its line, and not seen. */
export const RelationHit = ({ line: { path, ref } }: { line: RefLine }) => (
	<path className={styles.hit} d={path} data-ref={refKey(ref)} data-tool='' />
);

/** The room of a group of tables, behind them. */
export const Zone = ({
	isEditable,
	zone: { group, height, width, x, y },
}: {
	/** Whether its name takes the pointer. */
	isEditable: boolean;
	zone: GroupZone;
}) => (
	<g
		className={styles.zone}
		data-editable={isEditable || undefined}
		data-group={group.name}
		style={colored('--zone-color', group.color)}
		transform={`translate(${x} ${y})`}
	>
		{group.note !== undefined && <title>{group.note}</title>}
		<rect
			className={styles.zoneBox}
			height={height}
			rx={14}
			width={width}
		/>
		<text className={styles.zoneName} x={14} y={14}>
			{group.name}
		</text>
	</g>
);

/** The lines that say that what is carried is in line with something. */
export const Guides = ({ guides }: { guides: readonly Guide[] }) =>
	guides.map(({ at, axis, from, to }) => (
		<line
			className={styles.guide}
			data-tool=''
			key={axis}
			x1={axis === 'x' ? at : from}
			x2={axis === 'x' ? at : to}
			y1={axis === 'x' ? from : at}
			y2={axis === 'x' ? to : at}
		/>
	));
