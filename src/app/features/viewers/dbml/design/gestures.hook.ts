import { type PointerEvent, useRef } from 'react';
import { type Box } from '../../shell/panned-layer.hook.ts';
import { type Point } from '../../shell/view.model.ts';
import { type DbRefEnd, type Diagram, type TableBox } from '../dbml.model.ts';
import {
	columnPlace,
	type Guide,
	placeAt,
	snapped,
	within,
} from './design.model.ts';

/** How far the pointer goes before a press is a drag, in pixels. */
const DRAG_FROM = 3;

/** What is under way while a button of the pointer is down. */
export type Gesture =
	| { area: Box; kind: 'area' }
	| {
			at: number;
			before: string | undefined;
			column: string;
			id: string;
			kind: 'column';
	  }
	| {
			guides: readonly Guide[];
			kind: 'boxes';
			/** What the diagram took when it began: the view stays as it was. */
			own: Box;
			places: Record<string, Point>;
	  }
	| { from: DbRefEnd; kind: 'wire'; to: Point; over?: DbRefEnd };

type Held = { start: { x: number; y: number }; isMoved: boolean } & (
	| { boxes: readonly TableBox[]; kind: 'boxes'; lead: TableBox; own: Box }
	| { column: string; id: string; kind: 'column' }
	| { from: DbRefEnd; kind: 'wire' }
	| { kind: 'area'; point: Point }
);

export interface GestureProps {
	chosen: readonly string[];
	diagram: Diagram;
	gesture: Gesture | undefined;
	/** Whether the text can be changed: with less, boxes are only moved. */
	isDesign: boolean;
	scale: number;
	pointAt: (client: { clientX: number; clientY: number }) => Point;
	/** Told of what the pointer has done so far. */
	onGesture: (gesture: Gesture | undefined) => void;
	onArea: (ids: readonly string[]) => void;
	onColumn: (id: string, column: string, before: string | undefined) => void;
	onMove: (places: Record<string, Point>) => void;
	/** A press that went nowhere: on a box, or on a column of it. */
	onPress: (id: string, column: string | undefined, isAdded: boolean) => void;
	onRef: (from: DbRefEnd, to: DbRefEnd) => void;
}

const named = (target: EventTarget, name: string) =>
	target instanceof Element
		? (target.closest(`[data-${name}]`)?.getAttribute(`data-${name}`) ??
			undefined)
		: undefined;

/**
 * What the pointer does on a diagram: it carries boxes, puts a column elsewhere, draws a
 * relation from a column to another, and chooses what is in a rectangle.
 *
 * @param props - the diagram, and who is told of what is done
 *
 * @returns what the drawing listens to, and what lets go of what is held
 */
export const useGestures = ({
	chosen,
	diagram,
	gesture,
	isDesign,
	onArea,
	onColumn,
	onGesture,
	onMove,
	onPress,
	onRef,
	pointAt,
	scale,
}: GestureProps) => {
	const held = useRef<Held>(undefined);

	const cancel = () => {
		held.current = undefined;
		onGesture(undefined);
	};

	const begin = (event: PointerEvent, what: Held) => {
		event.stopPropagation();
		held.current = what;
	};

	const onPointerDown = (event: PointerEvent) => {
		if (event.button !== 0) return;

		const start = { x: event.clientX, y: event.clientY };
		const group = isDesign ? named(event.target, 'group') : undefined;
		const zone = diagram.groups.find((one) => one.group.name === group);
		const id = named(event.target, 'table') ?? zone?.group.tables[0];
		const lead = diagram.tables.find(({ table }) => table.id === id);

		if (!lead || id === undefined) {
			// with the background, what is in the rectangle that is drawn
			if (isDesign && event.shiftKey)
				begin(event, {
					isMoved: false,
					kind: 'area',
					point: pointAt(event),
					start,
				});

			return;
		}

		const port = isDesign ? named(event.target, 'port') : undefined;
		const column = isDesign ? named(event.target, 'column') : undefined;

		if (port !== undefined)
			return begin(event, {
				from: { column: port, table: id },
				isMoved: false,
				kind: 'wire',
				start,
			});
		if (column !== undefined)
			return begin(event, {
				column,
				id,
				isMoved: false,
				kind: 'column',
				start,
			});

		const ids = zone
			? zone.group.tables
			: chosen.includes(id)
				? chosen
				: [id];

		begin(event, {
			boxes: diagram.tables.filter(({ table }) => ids.includes(table.id)),
			isMoved: false,
			kind: 'boxes',
			lead,
			own: {
				height: diagram.height,
				width: diagram.width,
				x: diagram.x,
				y: diagram.y,
			},
			start,
		});
	};

	const carry = (
		{ boxes, lead, own }: Extract<Held, { kind: 'boxes' }>,
		by: Point,
		isFree: boolean,
	) => {
		const moved = { ...lead, x: lead.x + by.x, y: lead.y + by.y };
		const still = diagram.tables.filter(
			({ table }) => !boxes.some((box) => box.table.id === table.id),
		);
		const place =
			isDesign && !isFree
				? snapped(moved, still)
				: {
						guides: [],
						x: Math.round(moved.x),
						y: Math.round(moved.y),
					};

		onGesture({
			guides: place.guides,
			kind: 'boxes',
			own,
			places: Object.fromEntries(
				boxes.map((box) => [
					box.table.id,
					{
						x: box.x + place.x - lead.x,
						y: box.y + place.y - lead.y,
					},
				]),
			),
		});
	};

	const onPointerMove = (event: PointerEvent) => {
		const now = held.current;

		if (!now) return;

		const x = event.clientX - now.start.x;
		const y = event.clientY - now.start.y;

		if (!now.isMoved) {
			if (Math.hypot(x, y) < DRAG_FROM) return;

			now.isMoved = true;
			event.currentTarget.setPointerCapture?.(event.pointerId);
		}

		if (now.kind === 'boxes')
			return carry(now, { x: x / scale, y: y / scale }, event.altKey);

		const point = pointAt(event);

		if (now.kind === 'area')
			return onGesture({
				area: {
					height: Math.abs(point.y - now.point.y),
					width: Math.abs(point.x - now.point.x),
					x: Math.min(point.x, now.point.x),
					y: Math.min(point.y, now.point.y),
				},
				kind: 'area',
			});

		if (now.kind === 'wire') {
			const under = placeAt(diagram.tables, point);
			// on the head of a table, its key
			const column =
				under?.column ??
				under?.table.columns.find(({ isPrimary }) => isPrimary)?.name;
			const isOver =
				under !== undefined &&
				under.table.kind === undefined &&
				column !== undefined &&
				!(under.id === now.from.table && column === now.from.column);

			return onGesture({
				from: now.from,
				kind: 'wire',
				to: point,
				...(isOver && { over: { column, table: under.id } }),
			});
		}

		const box = diagram.tables.find(({ table }) => table.id === now.id);
		const place = box && columnPlace(box, now.column, point.y);

		onGesture(
			place && {
				at: place.at,
				before: place.before,
				column: now.column,
				id: now.id,
				kind: 'column',
			},
		);
	};

	const onPointerUp = (event: PointerEvent) => {
		const now = held.current;

		if (!now) return;

		cancel();

		if (!now.isMoved) {
			const isAdded = event.ctrlKey || event.metaKey || event.shiftKey;

			if (now.kind === 'boxes')
				return onPress(now.lead.table.id, undefined, isAdded);
			if (now.kind === 'column')
				return onPress(now.id, now.column, isAdded);
			if (now.kind === 'wire')
				return onPress(now.from.table, now.from.column, isAdded);

			return onArea([]);
		}

		if (gesture?.kind === 'boxes') onMove(gesture.places);
		else if (gesture?.kind === 'column')
			onColumn(gesture.id, gesture.column, gesture.before);
		else if (gesture?.kind === 'wire' && gesture.over)
			onRef(gesture.from, gesture.over);
		else if (gesture?.kind === 'area')
			onArea(within(diagram.tables, gesture.area));
	};

	return {
		/** Lets go of what is held, and leaves all as it was; whether something was. */
		cancel: () => {
			const isHeld = held.current !== undefined;

			if (isHeld) cancel();

			return isHeld;
		},
		handlers: {
			onPointerCancel: cancel,
			onPointerDown,
			onPointerMove,
			onPointerUp,
		},
	};
};
