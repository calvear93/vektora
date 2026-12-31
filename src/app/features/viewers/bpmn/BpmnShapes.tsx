import { memo } from 'react';
import { type Point } from '../shell/view.model.ts';
import { centreOf, markAt, roundPath } from './bpmn-geometry.model.ts';
import {
	GATEWAY_GLYPHS,
	type Glyph,
	MARKER_GLYPHS,
	STARTING_GATEWAY,
	TASK_GLYPHS,
	TRIGGER_GLYPHS,
} from './bpmn-icons.ts';
import { FONT_SIZE, LINE_HEIGHT, wrapText } from './bpmn-text.model.ts';
import { type Box, type BpmnEdge, type BpmnNode } from './bpmn.types.ts';
import styles from './BpmnShapes.module.css';

/** How round the corners of an activity are. */
const RADIUS = 9;

/** The band of a pool or a lane its name is in. */
const BAND = 30;

/** The size of what is drawn in a corner of a task, and at the foot of an activity. */
const TASK_ICON = 15;
const MARKER = 14;

/** How far the mark of what is chosen is from it. */
const RING_GAP = 4;

/** What the name of an activity leaves free: its icon over it, its markers under it. */
const ICON_ROOM = 22;
const MARKER_ROOM = 19;

const Mark = ({
	centre,
	glyph,
	size,
}: {
	centre: Point;
	glyph: Glyph;
	size: number;
}) => (
	<g
		className={styles.glyph}
		transform={`translate(${centre.x - size / 2} ${centre.y - size / 2}) scale(${size / 24})`}
	>
		{glyph.solid && <path className={styles.solid} d={glyph.solid} />}
		{glyph.line && <path d={glyph.line} />}
		{glyph.cut && <path className={styles.cut} d={glyph.cut} />}
	</g>
);

const Lines = ({
	className,
	lines,
	top,
	x,
}: {
	lines: string[];
	top: number;
	x: number;
	className?: string;
}) => (
	<text className={className}>
		{lines.map((line, index) => (
			<tspan
				// the lines of a name never change places

				key={index}
				x={x}
				// a third of the letters under the middle of the line: where they stand
				y={top + (index + 0.5) * LINE_HEIGHT + FONT_SIZE * 0.35}
			>
				{line}
			</tspan>
		))}
	</text>
);

const NameBeside = ({ box, name }: { box: Box | undefined; name: string }) =>
	box && (
		<Lines
			className={styles.beside}
			// it was laid out in these lines for a wider room: they come out the same
			lines={wrapText(name, box.width + 1)}
			top={box.y}
			x={box.x + box.width / 2}
		/>
	);

const EventShape = ({ node }: { node: BpmnNode }) => {
	const { bounds, trigger, type } = node;
	const { x, y } = centreOf(bounds);
	const radius = Math.min(bounds.width, bounds.height) / 2;
	const isThrown = type === 'endEvent' || type === 'throwEvent';
	const isDouble = type !== 'endEvent' && type !== 'startEvent';

	return (
		<>
			<circle className={styles.body} cx={x} cy={y} r={radius} />
			{isDouble && (
				<circle
					className={styles.inner}
					cx={x}
					cy={y}
					r={Math.max(radius - 3, 0)}
				/>
			)}
			{trigger && (
				<Mark
					centre={{ x, y }}
					glyph={
						TRIGGER_GLYPHS[trigger][isThrown ? 'thrown' : 'caught']
					}
					size={radius * (isDouble ? 1 : 1.12)}
				/>
			)}
		</>
	);
};

const GatewayShape = ({ node }: { node: BpmnNode }) => {
	const { bounds, isPlain, isStarting, type } = node;
	const { x, y } = centreOf(bounds);
	const glyph =
		type === 'eventGateway' && isStarting
			? STARTING_GATEWAY
			: GATEWAY_GLYPHS[type];

	return (
		<>
			<path
				className={styles.body}
				d={`M ${x} ${bounds.y} L ${bounds.x + bounds.width} ${y} L ${x} ${bounds.y + bounds.height} L ${bounds.x} ${y} Z`}
			/>
			{glyph && !isPlain && (
				<Mark centre={{ x, y }} glyph={glyph} size={bounds.width / 2} />
			)}
		</>
	);
};

const Markers = ({ node: { bounds, markers } }: { node: BpmnNode }) =>
	markers.map((marker, index) => (
		<Mark
			centre={{
				y: bounds.y + bounds.height - MARKER / 2 - 4,
				x:
					bounds.x +
					bounds.width / 2 +
					(index - (markers.length - 1) / 2) * (MARKER + 4),
			}}
			glyph={MARKER_GLYPHS[marker]}
			key={marker}
			size={MARKER}
		/>
	));

// the lines of the name of an activity, and where the first begins: in the middle of it,
// unless its icon or its markers are there
const placeName = (
	{ bounds, isExpanded, markers, name }: BpmnNode,
	hasIcon: boolean,
) => {
	const width = Math.max(bounds.width - 12, 10);

	if (isExpanded) return { lines: wrapText(name, width, 1), top: 7 };

	const foot = markers.length > 0 ? MARKER_ROOM : 5;
	const room = (head: number) =>
		Math.floor((bounds.height - head - foot) / LINE_HEIGHT);
	const lines = wrapText(name, width, Math.max(1, room(5)));
	const middle = (bounds.height - lines.length * LINE_HEIGHT) / 2;
	const top = Math.min(
		middle,
		bounds.height - foot - lines.length * LINE_HEIGHT,
	);

	if (!hasIcon || top >= ICON_ROOM - 4) return { lines, top };

	const under = wrapText(name, width, Math.max(1, room(ICON_ROOM)));

	return {
		lines: under,
		top:
			ICON_ROOM +
			Math.max(
				0,
				bounds.height - ICON_ROOM - foot - under.length * LINE_HEIGHT,
			) /
				2,
	};
};

const ActivityShape = ({ node }: { node: BpmnNode }) => {
	const { bounds, type } = node;
	const { height, width, x, y } = bounds;
	const icon = TASK_GLYPHS[type];
	const { lines, top } = placeName(node, icon !== undefined);

	return (
		<>
			<rect
				className={styles.body}
				height={height}
				rx={RADIUS}
				width={width}
				x={x}
				y={y}
			/>
			{type === 'transaction' && width > 6 && height > 6 && (
				<rect
					className={styles.inner}
					height={height - 6}
					rx={RADIUS - 3}
					width={width - 6}
					x={x + 3}
					y={y + 3}
				/>
			)}
			{icon && (
				<Mark
					centre={{ x: x + 14, y: y + 14 }}
					glyph={icon}
					size={TASK_ICON}
				/>
			)}
			<Lines
				className={node.isExpanded ? styles.title : styles.name}
				lines={lines}
				top={y + top}
				x={x + width / 2}
			/>
			<Markers node={node} />
		</>
	);
};

const PoolShape = ({ node }: { node: BpmnNode }) => {
	const { bounds, isExpanded, isVertical, name, type } = node;
	const { height, width, x, y } = bounds;
	const isBlank = type === 'pool' && !isExpanded;
	const long = isVertical || isBlank ? width : height;
	const lines = wrapText(name, Math.max(long - 12, 10), isBlank ? 3 : 2);
	const across = isBlank ? height : BAND;
	const box = { height, rx: 4, width, x, y };
	const band = isVertical
		? { height: BAND, width, x, y }
		: { height, width: BAND, x, y };
	const middle = isBlank ? centreOf(bounds) : centreOf(band);

	return (
		<>
			<rect className={isBlank ? styles.blank : styles.body} {...box} />
			{!isBlank && <rect className={styles.band} rx={4} {...band} />}
			<g
				transform={
					isVertical || isBlank
						? undefined
						: `rotate(-90 ${middle.x} ${middle.y})`
				}
			>
				<Lines
					className={styles.title}
					lines={lines}
					top={
						middle.y -
						Math.min(lines.length * LINE_HEIGHT, across) / 2
					}
					x={middle.x}
				/>
			</g>
			<Markers node={node} />
		</>
	);
};

const FOLD = 10;

const DataShape = ({ node }: { node: BpmnNode }) => {
	const { bounds, type } = node;
	const { height, width, x, y } = bounds;

	if (type === 'dataStore') {
		const rise = Math.min(height / 6, 8);
		const lid = (at: number) =>
			`M ${x} ${at} a ${width / 2} ${rise} 0 0 0 ${width} 0`;

		return (
			<>
				<path
					className={styles.body}
					d={`M ${x} ${y + rise} a ${width / 2} ${rise} 0 0 1 ${width} 0 V ${y + height - rise} a ${width / 2} ${rise} 0 0 1 ${-width} 0 Z`}
				/>
				<path
					className={styles.inner}
					d={`${lid(y + rise)} ${lid(y + rise + 5)}`}
				/>
			</>
		);
	}

	const right = x + width;

	return (
		<>
			<path
				className={styles.body}
				d={`M ${x} ${y} H ${right - FOLD} L ${right} ${y + FOLD} V ${y + height} H ${x} Z`}
			/>
			<path
				className={styles.inner}
				d={`M ${right - FOLD} ${y} V ${y + FOLD} H ${right}`}
			/>
			{type !== 'dataObject' && (
				<Mark
					centre={{ x: x + 11, y: y + 11 }}
					glyph={
						TRIGGER_GLYPHS.link[
							type === 'dataInput' ? 'caught' : 'thrown'
						]
					}
					size={14}
				/>
			)}
			<Markers node={node} />
		</>
	);
};

const NoteShape = ({ node: { bounds, name } }: { node: BpmnNode }) => {
	const { height, width, x, y } = bounds;
	const lines = wrapText(
		name,
		Math.max(width - 10, 10),
		Math.max(1, Math.floor(height / LINE_HEIGHT)),
	);

	return (
		<>
			<rect
				className={styles.clear}
				height={height}
				width={width}
				x={x}
				y={y}
			/>
			<path
				className={styles.bracket}
				d={`M ${x + 9} ${y} H ${x} V ${y + height} H ${x + 9}`}
			/>
			<Lines
				className={styles.note}
				lines={lines}
				top={y + (height - lines.length * LINE_HEIGHT) / 2}
				x={x + 7}
			/>
		</>
	);
};

const GroupShape = ({ node: { bounds, name } }: { node: BpmnNode }) => (
	<>
		<rect className={styles.outline} rx={RADIUS} {...bounds} />
		<Lines
			className={styles.title}
			lines={wrapText(name, Math.max(bounds.width - 12, 10), 1)}
			top={bounds.y + 5}
			x={bounds.x + bounds.width / 2}
		/>
	</>
);

/** Which drawing a node has, and which colours: it is written on it for the style. */
const familyOf = ({ type }: BpmnNode) => {
	if (type.endsWith('Event')) return 'event';
	if (type.endsWith('Gateway')) return 'gateway';
	if (type.startsWith('data')) return 'data';

	return type === 'annotation' ||
		type === 'group' ||
		type === 'lane' ||
		type === 'pool'
		? type
		: 'activity';
};

const SHAPES = {
	activity: ActivityShape,
	annotation: NoteShape,
	data: DataShape,
	event: EventShape,
	gateway: GatewayShape,
	group: GroupShape,
	lane: PoolShape,
	pool: PoolShape,
};

export interface NodeShapeProps {
	node: BpmnNode;
	/** What it is and its name, for who cannot see it. */
	title: string;
	/** Whether it has the name that is looked for, and is the one on show. */
	found?: 'current' | 'match';
	isSelected?: boolean;
	/** Whether the keyboard comes to it first: the arrows go from it to the others. */
	isStop?: boolean;
}

/**
 * A node of a diagram: an event, an activity, a gateway, a pool.
 *
 * @param props - node shape props
 *
 * @returns node shape
 */
export const NodeShape = memo(
	({ found, isSelected = false, isStop, node, title }: NodeShapeProps) => {
		const { bounds, isNonInterrupting, label, name, type } = node;
		const family = familyOf(node);
		const Shape = SHAPES[family];

		return (
			<g
				aria-label={title}
				aria-pressed={isSelected}
				className={styles.node}
				data-family={family}
				data-found={found}
				data-node={node.id}
				data-open={node.isExpanded || undefined}
				data-soft={isNonInterrupting || undefined}
				data-type={type}
				role='button'
				tabIndex={isStop ? 0 : -1}
			>
				<Shape node={node} />
				<NameBeside box={label} name={name} />
				<rect
					className={styles.ring}
					height={bounds.height + 2 * RING_GAP}
					rx={RADIUS + RING_GAP}
					width={bounds.width + 2 * RING_GAP}
					x={bounds.x - RING_GAP}
					y={bounds.y - RING_GAP}
				/>
			</g>
		);
	},
);

/** The marks at the ends of a line, drawn at zero for a line that goes right. */
const ARROW = 'M 0 0 L -9 4.5 L -9 -4.5 Z';
const OPEN_ARROW = 'M -8 5 L 0 0 L -8 -5';
const SLASH = 'M -13 -5 L -7 5';
const DIAMOND = 'M 0 0 L -8 5 L -16 0 L -8 -5 Z';

const Ends = ({ edge }: { edge: BpmnEdge }) => {
	const { heads, isConditional, isDefault, points, type } = edge;
	const end = markAt(points, 'end');
	const start = markAt(points, 'start');

	if (type === 'messageFlow')
		return (
			<>
				<path className={styles.hollow} d={ARROW} transform={end} />
				<circle
					className={styles.hollow}
					cx={-3.5}
					r={3.5}
					transform={start}
				/>
			</>
		);

	if (type !== 'sequenceFlow')
		return (
			<>
				{heads && (
					<path
						className={styles.open}
						d={OPEN_ARROW}
						transform={end}
					/>
				)}
				{heads === 'both' && (
					<path
						className={styles.open}
						d={OPEN_ARROW}
						transform={start}
					/>
				)}
			</>
		);

	return (
		<>
			<path className={styles.arrow} d={ARROW} transform={end} />
			{isDefault && (
				<path className={styles.open} d={SLASH} transform={start} />
			)}
			{isConditional && !isDefault && (
				<path className={styles.hollow} d={DIAMOND} transform={start} />
			)}
		</>
	);
};

export interface EdgeShapeProps {
	edge: BpmnEdge;
	isSelected?: boolean;
	/** `active` for what is marked, `dim` for the rest while something is. */
	state?: 'active' | 'dim';
}

/**
 * An edge of a diagram: a flow, or an association.
 *
 * @param props - edge shape props
 *
 * @returns edge shape
 */
export const EdgeShape = memo(({ edge, isSelected, state }: EdgeShapeProps) => {
	const { label, name, points, type } = edge;
	const isArrowed = type === 'messageFlow' || type === 'sequenceFlow';
	const path = roundPath(points, isArrowed ? 7 : 0);

	return (
		<g
			className={styles.edge}
			data-edge={edge.id}
			data-selected={isSelected || undefined}
			data-state={state}
			data-type={type}
		>
			<path className={styles.reach} d={path} />
			<path className={styles.line} d={path} />
			<Ends edge={edge} />
			<NameBeside box={label} name={name} />
		</g>
	);
});
