import { type PointerEvent, useEffect, useRef } from 'react';
import { type Box, type ViewListener } from './panned-layer.hook.ts';
import { type Point } from './view.model.ts';
import styles from './Minimap.module.css';

/** The room a minimap has, in pixels: the drawing keeps its shape within it. */
const ROOM = { height: 108, width: 164 };

/** Props of the small drawing that says what part of a large one is on show. */
export interface MinimapProps {
	/** What the drawing has: a small block for each. */
	boxes: readonly (Box & { id: string; isLit?: boolean })[];
	label: string;
	/** What the whole drawing takes. */
	own: Box;
	/** Tells of each move of the drawing. */
	follow: (listener: ViewListener) => () => void;
	/** Puts a place of the drawing in the middle. */
	onCentre: (point: Point) => void;
}

/**
 * A large drawing, small: its boxes, and a frame around the part that is on show. A
 * press or a drag on it goes there.
 *
 * @param props - minimap props
 *
 * @returns minimap
 */
export const Minimap = ({
	boxes,
	follow,
	label,
	onCentre,
	own,
}: MinimapProps) => {
	const frame = useRef<SVGRectElement>(null);
	const scale = Math.min(ROOM.width / own.width, ROOM.height / own.height);

	useEffect(
		() =>
			follow((view, pane) => {
				// what of the drawing is on show, cut at its edges: a frame that leaves the
				// minimap says nothing
				const left = Math.max(0, -view.x / view.scale);
				const top = Math.max(0, -view.y / view.scale);
				const right = Math.min(
					own.width,
					(pane.width - view.x) / view.scale,
				);
				const bottom = Math.min(
					own.height,
					(pane.height - view.y) / view.scale,
				);

				for (const [name, value] of Object.entries({
					height: Math.max(0, bottom - top),
					width: Math.max(0, right - left),
					x: own.x + left,
					y: own.y + top,
				}))
					frame.current?.setAttribute(name, String(value));
			}),
		[follow, own.height, own.width, own.x, own.y],
	);

	const go = (event: PointerEvent<SVGSVGElement>) => {
		const bounds = event.currentTarget.getBoundingClientRect();

		onCentre({
			x:
				own.x +
				((event.clientX - bounds.left) / bounds.width) * own.width,
			y:
				own.y +
				((event.clientY - bounds.top) / bounds.height) * own.height,
		});
	};

	return (
		<svg
			aria-label={label}
			className={styles.map}
			data-minimap=''
			height={own.height * scale}
			onPointerDown={(event) => {
				if (event.button !== 0) return;

				event.currentTarget.setPointerCapture(event.pointerId);
				go(event);
			}}
			onPointerMove={(event) => {
				if (event.currentTarget.hasPointerCapture(event.pointerId))
					go(event);
			}}
			role='img'
			viewBox={`${own.x} ${own.y} ${own.width} ${own.height}`}
			width={own.width * scale}
		>
			{boxes.map(({ height, id, isLit, width, x, y }) => (
				<rect
					className={styles.box}
					data-lit={isLit || undefined}
					height={height}
					key={id}
					rx={8}
					width={width}
					x={x}
					y={y}
				/>
			))}
			<rect className={styles.frame} ref={frame} />
		</svg>
	);
};
