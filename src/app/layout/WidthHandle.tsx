import { type PointerEvent, type RefObject, useRef } from 'react';
import styles from './side-bar/SideBar.module.css';

/** How much an arrow key changes the width of a bar. */
const KEY_STEP = 16;

export interface WidthHandleProps {
	/** What it sets the width of. */
	bar: RefObject<HTMLElement | null>;
	/** The way its bar grows. */
	grows: 'left' | 'right' | 'up';
	label: string;
	max: number;
	min: number;
	/** Pressed twice: the usual width. */
	onReset: () => void;
	onResize: (width: number) => void;
	value: number;
}

/**
 * The inner edge of a bar: dragged, or with the arrow keys, it sets its width; the one
 * of the bar at the bottom, its height.
 *
 * @param props - width handle props
 *
 * @returns width handle
 */
export const WidthHandle = ({
	bar,
	grows,
	label,
	max,
	min,
	onReset,
	onResize,
	value,
}: WidthHandleProps) => {
	// dragged, the bar follows the pointer by its style alone, once a frame: the settings
	// are told where it was left, and not at every pixel on the way
	const dragged = useRef<number>(undefined);
	const frame = useRef(0);
	const draw = () => {
		frame.current = 0;
		if (dragged.current !== undefined)
			bar.current?.style.setProperty(
				'--bar-drag-width',
				// who is told decides what a width far in or far out means: until then
				// the bar stays within what it can be
				`${Math.min(max, Math.max(min, dragged.current))}px`,
			);
	};
	const leave = () => {
		const node = bar.current;
		const width = dragged.current;

		cancelAnimationFrame(frame.current);
		frame.current = 0;
		dragged.current = undefined;
		// told before it stops being dragged: a step of the keyboard means something else
		if (width !== undefined) onResize(width);
		node?.removeAttribute('data-resizing');
		if (width === undefined) return;

		// what the settings say is drawn by now: the width of the drag is let go of
		requestAnimationFrame(() =>
			node?.style.removeProperty('--bar-drag-width'),
		);
	};
	const widthAt = (event: PointerEvent) => {
		const box = bar.current?.getBoundingClientRect();

		if (!box) return value;

		if (grows === 'up') return box.bottom - event.clientY;

		return grows === 'right'
			? event.clientX - box.left
			: box.right - event.clientX;
	};

	return (
		// a separator that takes the keyboard is a control: it sets a width
		// eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
		<div
			aria-label={label}
			aria-orientation={grows === 'up' ? 'horizontal' : 'vertical'}
			aria-valuemax={max}
			aria-valuemin={min}
			aria-valuenow={value}
			className={styles.handle}
			onDoubleClick={onReset}
			onKeyDown={(event) => {
				const steps: Partial<Record<string, number>> =
					grows === 'up'
						? { ArrowDown: -KEY_STEP, ArrowUp: KEY_STEP }
						: {
								ArrowLeft:
									grows === 'left' ? KEY_STEP : -KEY_STEP,
								ArrowRight:
									grows === 'left' ? -KEY_STEP : KEY_STEP,
							};
				const step = steps[event.key];

				if (step) onResize(value + step);
			}}
			onPointerDown={(event) => {
				event.currentTarget.setPointerCapture(event.pointerId);
				bar.current?.setAttribute('data-resizing', '');
			}}
			onPointerMove={(event) => {
				if (!event.currentTarget.hasPointerCapture(event.pointerId))
					return;

				dragged.current = widthAt(event);
				frame.current ||= requestAnimationFrame(draw);
			}}
			// the system may take the pointer (Alt+Tab, a touch): it is over all the same
			onLostPointerCapture={leave}
			onPointerUp={leave}
			role='separator'
			// eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
			tabIndex={0}
		/>
	);
};
