import {
	type KeyboardEvent,
	type PointerEvent,
	useEffect,
	useEffectEvent,
	useRef,
	useState,
} from 'react';
import {
	fitView,
	type Size,
	type View,
	zoomView,
	ZOOM_STEP,
} from './view.model.ts';

/** How much of a zoom one unit of the wheel is. */
const WHEEL_ZOOM = 0.0015;

/**
 * What is looked at from closer or further: a picture, a diagram. Until the person moves
 * it, all of it is on show, whatever the size of its pane. The wheel zooms where the
 * pointer is, a drag moves it, and `+`, `-` and `0` do as they say.
 *
 * @param own - the size of what is drawn
 * @param limits - the room left around it, and how large it may be to start with
 * @param limits.margin - the room around it, in pixels
 * @param limits.most - the largest it is drawn when all of it fits
 *
 * @returns the view, what its pane needs, and what its buttons do
 */
export const usePannedView = (
	own: Size,
	limits?: { margin?: number; most?: number },
) => {
	const pane = useRef<HTMLDivElement>(null);
	const drag = useRef<{ view: View; x: number; y: number }>(undefined);
	const [size, setSize] = useState<Size>({ height: 0, width: 0 });
	const [moved, setMoved] = useState<View>();
	const view = moved ?? fitView(own, size, limits);
	const centre = { x: size.width / 2, y: size.height / 2 };

	useEffect(() => {
		const element = pane.current;

		if (!element) return;

		const observer = new ResizeObserver(() =>
			setSize({
				height: element.clientHeight,
				width: element.clientWidth,
			}),
		);

		observer.observe(element);

		return () => observer.disconnect();
	}, []);

	const onWheel = useEffectEvent((event: WheelEvent) => {
		const { left, top } = pane.current!.getBoundingClientRect();

		// the pane does not scroll: the wheel zooms, around where the pointer is
		event.preventDefault();
		setMoved(
			zoomView(view, Math.exp(-event.deltaY * WHEEL_ZOOM), {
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

	const zoom = (step: -1 | 1) =>
		setMoved(zoomView(view, ZOOM_STEP ** step, centre));
	const fit = () => setMoved(undefined);

	return {
		fit,
		isWhole: moved === undefined,
		pane,
		size,
		view,
		zoom,
		setScale: (scale: number) =>
			setMoved(zoomView(view, scale / view.scale, centre)),
		grab: {
			tabIndex: 0,
			onKeyDown: (event: KeyboardEvent) => {
				if (event.ctrlKey || event.metaKey || event.altKey) return;

				if (event.key === '+' || event.key === '=') zoom(1);
				else if (event.key === '-') zoom(-1);
				else if (event.key === '0') fit();
				else return;

				event.preventDefault();
			},
			onPointerCancel: () => {
				drag.current = undefined;
			},
			onPointerDown: (event: PointerEvent) => {
				if (event.button !== 0) return;

				// the drag goes on when the pointer leaves the pane
				event.currentTarget.setPointerCapture(event.pointerId);
				drag.current = { view, x: event.clientX, y: event.clientY };
			},
			onPointerMove: (event: PointerEvent) => {
				const start = drag.current;

				if (!start) return;

				setMoved({
					scale: start.view.scale,
					x: start.view.x + event.clientX - start.x,
					y: start.view.y + event.clientY - start.y,
				});
			},
			onPointerUp: () => {
				drag.current = undefined;
			},
		},
	};
};
