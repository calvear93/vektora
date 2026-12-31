import {
	type KeyboardEvent,
	type PointerEvent,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';
import {
	fitView,
	type Point,
	type Size,
	type View,
	ZOOM_STEP,
	zoomView,
} from './view.model.ts';

/** A place in the drawing, and the size of what is there. */
export interface Box extends Point, Size {}

/** Told of each move: from where the drawing is looked at, and how large its pane is. */
export type ViewListener = (view: View, pane: Size) => void;

/** How much of a zoom one unit of the wheel is. */
const WHEEL_ZOOM = 0.0015;

/** How far the pointer goes before a press is a drag, in pixels. */
const DRAG_FROM = 4;

/** How far an arrow moves the diagram, in pixels. */
const KEY_MOVE = 60;

/** The room left around a diagram, and around what is brought into sight. */
const MARGIN = 24;

/** The foot of the pane, where its buttons are: all of the diagram is over it. */
const FOOT = 48;

/** How large what is looked for is drawn, at least and at most. */
const READABLE = { least: 0.8, most: 1.5 };

/** How long the way to what is looked for takes, in milliseconds. */
const TRAVEL = 220;

const START = { isWhole: true, scale: 1 };

const ARROWS: Record<string, Point | undefined> = {
	ArrowDown: { x: 0, y: -1 },
	ArrowLeft: { x: 1, y: 0 },
	ArrowRight: { x: -1, y: 0 },
	ArrowUp: { x: 0, y: 1 },
};

// how far something goes to be in sight, along one side of the pane: its start when it does
// not fit
const shift = (from: number, length: number, room: number) =>
	from < MARGIN || length > room - 2 * MARGIN
		? MARGIN - from
		: Math.min(0, room - MARGIN - from - length);

/**
 * A large drawing that is looked at from closer or further, as `usePannedView` does, for
 * one of thousands of shapes: a drag writes where its layer is and nothing else, so
 * React draws nothing while it moves. Until the person moves it, all of it is on show.
 *
 * @param own - what the drawing takes, in its own units
 * @param isStill - whether it goes where it is told at once: the person asked for less motion
 *
 * @returns what its pane and its layer need, and what its buttons do
 */
export const usePannedLayer = (own: Box, isStill: boolean) => {
	const pane = useRef<HTMLDivElement>(null);
	const layer = useRef<SVGGElement>(null);
	const view = useRef<View>({ scale: 1, x: 0, y: 0 });
	const size = useRef<Size>({ height: 0, width: 0 });
	const drag = useRef<{ view: View; x: number; y: number }>(undefined);
	const wasDragged = useRef(false);
	const travel = useRef(0);
	const told = useRef(START);
	const listeners = useRef(new Set<ViewListener>());
	/** What the buttons say of the view: how large it is, not where. */
	const [shown, setShown] = useState(START);

	const tell = () => {
		for (const listener of listeners.current)
			listener(view.current, size.current);
	};

	const show = (next: View, isWhole = false) => {
		view.current = next;
		layer.current?.setAttribute(
			'transform',
			`translate(${next.x} ${next.y}) scale(${next.scale})`,
		);
		tell();

		if (
			told.current.isWhole === isWhole &&
			told.current.scale === next.scale
		)
			return;

		told.current = { isWhole, scale: next.scale };
		setShown(told.current);
	};

	const stop = () => cancelAnimationFrame(travel.current);

	const fit = () => {
		stop();
		show(
			fitView(
				own,
				{
					height: size.current.height - FOOT,
					width: size.current.width,
				},
				{ margin: MARGIN },
			),
			true,
		);
	};

	const travelTo = (to: View) => {
		stop();

		if (isStill) {
			show(to);

			return;
		}

		const from = view.current;
		const start = performance.now();
		const step = (now: number) => {
			const share = Math.min(1, Math.max(0, now - start) / TRAVEL);
			const eased = 1 - (1 - share) ** 3;
			const between = (a: number, b: number) => a + (b - a) * eased;

			show(
				share === 1
					? to
					: {
							scale: between(from.scale, to.scale),
							x: between(from.x, to.x),
							y: between(from.y, to.y),
						},
			);

			if (share < 1) travel.current = requestAnimationFrame(step);
		};

		travel.current = requestAnimationFrame(step);
	};

	const refit = useEffectEvent(() => {
		if (told.current.isWhole) fit();
	});

	const origin = useRef<Point>({ x: own.x, y: own.y });

	// before it is painted: the layer has no place of its own until then
	useLayoutEffect(() => {
		const element = pane.current;

		if (element)
			size.current = {
				height: element.clientHeight,
				width: element.clientWidth,
			};

		const { scale, x, y } = view.current;
		const was = origin.current;

		origin.current = { x: own.x, y: own.y };

		// what was in sight stays where it was, though the drawing begins elsewhere now
		if (!told.current.isWhole && (was.x !== own.x || was.y !== own.y))
			show({
				scale,
				x: x + (own.x - was.x) * scale,
				y: y + (own.y - was.y) * scale,
			});

		refit();
	}, [own.height, own.width, own.x, own.y]);

	useEffect(() => {
		const element = pane.current;

		if (!element) return;

		const observer = new ResizeObserver(() => {
			size.current = {
				height: element.clientHeight,
				width: element.clientWidth,
			};
			refit();
			tell();
		});

		observer.observe(element);

		return () => {
			observer.disconnect();
			cancelAnimationFrame(travel.current);
		};
	}, []);

	const onWheel = useEffectEvent((event: WheelEvent) => {
		const { left, top } = pane.current!.getBoundingClientRect();

		// the pane does not scroll: the wheel zooms, around where the pointer is
		event.preventDefault();
		stop();
		show(
			zoomView(view.current, Math.exp(-event.deltaY * WHEEL_ZOOM), {
				x: event.clientX - left,
				y: event.clientY - top,
			}),
		);
	});

	// React listens to the wheel passively, and a passive listener cannot keep the page still
	useEffect(() => {
		const element = pane.current;
		const listener = (event: WheelEvent) => onWheel(event);

		element?.addEventListener('wheel', listener, { passive: false });

		return () => element?.removeEventListener('wheel', listener);
	}, []);

	const zoomBy = (factor: number) => {
		stop();
		show(
			zoomView(view.current, factor, {
				x: size.current.width / 2,
				y: size.current.height / 2,
			}),
		);
	};

	const zoom = (step: -1 | 1) => zoomBy(ZOOM_STEP ** step);

	return {
		fit,
		isWhole: shown.isWhole,
		layer,
		pane,
		scale: shown.scale,
		zoom,
		grab: {
			tabIndex: 0,
			onKeyDown: (event: KeyboardEvent) => {
				if (event.ctrlKey || event.metaKey || event.altKey) return;

				const arrow = ARROWS[event.key];

				if (event.key === '+' || event.key === '=') zoom(1);
				else if (event.key === '-') zoom(-1);
				else if (event.key === '0') fit();
				else if (arrow) {
					stop();
					show({
						scale: view.current.scale,
						x: view.current.x + arrow.x * KEY_MOVE,
						y: view.current.y + arrow.y * KEY_MOVE,
					});
				} else return;

				event.preventDefault();
			},
			onPointerCancel: () => {
				drag.current = undefined;
			},
			onPointerDown: (event: PointerEvent) => {
				if (event.button !== 0) return;

				stop();
				wasDragged.current = false;
				drag.current = {
					view: view.current,
					x: event.clientX,
					y: event.clientY,
				};
			},
			onPointerMove: (event: PointerEvent) => {
				const start = drag.current;

				if (!start) return;

				const x = event.clientX - start.x;
				const y = event.clientY - start.y;

				if (!wasDragged.current) {
					if (Math.hypot(x, y) < DRAG_FROM) return;

					// from here on it is a drag, and it goes on when the pointer leaves
					// the pane; a press that stays is a click on what is under it
					wasDragged.current = true;
					event.currentTarget.setPointerCapture(event.pointerId);
				}

				show({
					scale: start.view.scale,
					x: start.view.x + x,
					y: start.view.y + y,
				});
			},
			onPointerUp: () => {
				drag.current = undefined;
			},
		},
		/**
		 * Tells of each move, without React drawing anything for it.
		 *
		 * @param listener - what is told, also now
		 *
		 * @returns what stops telling it
		 */
		follow: (listener: ViewListener) => {
			listeners.current.add(listener);
			listener(view.current, size.current);

			return () => void listeners.current.delete(listener);
		},
		/**
		 * Puts a place of the drawing in the middle of the pane, at the scale there is.
		 *
		 * @param point - the place, in the units of the drawing
		 */
		centre: (point: Point) => {
			const { scale } = view.current;

			stop();
			show({
				scale,
				x: size.current.width / 2 - (point.x - own.x) * scale,
				y: size.current.height / 2 - (point.y - own.y) * scale,
			});
		},
		/** Leaves the drawing where it is: it no longer goes back to being whole by itself. */
		hold: () => show(view.current),
		/**
		 * What place of the drawing is at a place of the window.
		 *
		 * @param client - the place of the window; the middle of the pane when it is not said
		 *
		 * @returns the place, in the units of the drawing
		 */
		pointAt: (client?: { clientX: number; clientY: number }): Point => {
			const { scale, x, y } = view.current;
			const { left = 0, top = 0 } =
				pane.current?.getBoundingClientRect() ?? {};
			const at = client
				? { x: client.clientX - left, y: client.clientY - top }
				: { x: size.current.width / 2, y: size.current.height / 2 };

			return {
				x: (at.x - x) / scale + own.x,
				y: (at.y - y) / scale + own.y,
			};
		},
		/** Whether the press that just ended moved the drawing: it chose nothing. */
		isDragged: () => wasDragged.current,
		setScale: (scale: number) => zoomBy(scale / view.current.scale),
		/**
		 * Takes the middle of the pane to something, as large as it can be read.
		 *
		 * @param box - the place of it in the drawing
		 */
		goTo: (box: Box) => {
			const x = box.x + box.width / 2;
			const y = box.y + box.height / 2;
			const scale = Math.min(
				READABLE.most,
				Math.max(READABLE.least, view.current.scale),
			);

			travelTo({
				scale,
				x: size.current.width / 2 - (x - own.x) * scale,
				y: size.current.height / 2 - (y - own.y) * scale,
			});
		},
		/**
		 * Moves the drawing just enough for something to be in sight.
		 *
		 * @param box - the place of it in the drawing
		 * @param covered - how much of the end of the pane something else covers
		 */
		reveal: (box: Box, covered = 0) => {
			const { scale, x, y } = view.current;
			const left = x + (box.x - own.x) * scale;
			const top = y + (box.y - own.y) * scale;
			const isInSight =
				left >= 0 &&
				top >= 0 &&
				left + box.width * scale <= size.current.width - covered &&
				top + box.height * scale <= size.current.height;

			if (isInSight || size.current.width === 0) return;

			travelTo({
				scale,
				y: y + shift(top, box.height * scale, size.current.height),
				x:
					x +
					shift(
						left,
						box.width * scale,
						size.current.width - covered,
					),
			});
		},
	};
};
