import {
	type KeyboardEvent,
	type PointerEvent,
	useEffect,
	useRef,
	useState,
} from 'react';
import { type Ghost, liftGhost } from '../drag/drag-ghost.ts';
import {
	type Anchor,
	closeUp,
	nearestPlace,
	type Span,
} from '../drag/drag-place.model.ts';
import { pressToDrag } from '../drag/drag-press.ts';
import { layoutPoint, SLIDES, useSlide } from '../drag/slide.hook.ts';
import { shift } from './sortable.model.ts';

const STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1 };

/** An item being dragged, and the order with it where it would go. */
interface Draft {
	id: string;
	order: readonly string[];
}

/**
 * A column the person puts in order: dragging an item by its handle, or with the
 * arrows while its handle has the focus. The item follows the pointer and the others
 * make room for it; the new order is told once, when it is let go, and Escape leaves
 * the one there was.
 *
 * @param ids - what the column holds, in order
 * @param onChange - told the new order
 *
 * @returns the order to draw, and what to spread on the column, on each item and on
 *   its handle
 */
export const useSortable = (
	ids: readonly string[],
	onChange: (ids: readonly string[]) => void,
) => {
	const column = useRef<HTMLElement | null>(null);
	// the order while an item is dragged, and until it lands
	const [draft, setDraft] = useState<Draft | null>(null);
	// the item whose handle keeps the focus once it moved with the keyboard
	const moved = useRef<string | null>(null);
	const order = draft?.order ?? ids;
	// the last drag: one that lands does not touch what another one drew since
	const last = useRef(0);

	const itemOf = (id: string) =>
		column.current?.querySelector<HTMLElement>(
			`[data-sort-id="${CSS.escape(id)}"]`,
		);

	useSlide(column, order.join('\n'));

	useEffect(() => {
		if (!moved.current) return;

		// an element that moves in the page loses the focus
		itemOf(moved.current)
			?.querySelector<HTMLElement>('[data-sort-handle]')
			?.focus();
		moved.current = null;
	});

	// what is dragged past the part of the column in sight brings the rest with it
	useEffect(() => {
		if (draft) itemOf(draft.id)?.scrollIntoView({ block: 'nearest' });
	}, [draft]);

	const start = (id: string, event: PointerEvent<HTMLElement>) => {
		const root = column.current;
		// what is on show: the order of the drag before may not be told back yet
		const from = order;
		const rest = from.filter((other) => other !== id);
		let ghost: Ghost;
		let anchors: Array<Anchor<number>> = [];
		let at = from.indexOf(id);
		let turn = 0;

		if (!root) return;

		const spanOf = (of: string): Span | undefined => {
			const item = itemOf(of);

			return item
				? {
						size: item.offsetHeight,
						start: layoutPoint(item, root).y,
					}
				: undefined;
		};
		const show = () =>
			setDraft((current) => {
				const next = rest.toSpliced(at, 0, id);

				return current?.id === id &&
					next.join('\n') === current.order.join('\n')
					? current
					: { id, order: next };
			});

		pressToDrag(event, root, {
			onStart: () => {
				turn = ++last.current;

				const spans = from.map((of) => spanOf(of));
				const lifted = spans[at]!;
				const next = spans[at + 1];
				const before = spans[at - 1];
				// how far one starts from the next, or from the one before
				const step = next
					? next.start - lifted.start
					: before
						? lifted.size +
							lifted.start -
							before.start -
							before.size
						: lifted.size;
				let end = 0;

				anchors = rest.flatMap((of, place) => {
					const span = spans[from.indexOf(of)];

					if (!span) return [];

					const closed = closeUp(span, lifted, step);

					end = closed.start + closed.size + step - lifted.size;

					return [{ at: closed.start, place }];
				});
				anchors.push({ at: end, place: rest.length });
				ghost = liftGhost(itemOf(id)!, {
					x: event.clientX,
					y: event.clientY,
				});
				show();
			},
			onMove: ({ clientX: x, clientY: y }) => {
				ghost.move({ x, y });
				at =
					nearestPlace(
						anchors,
						ghost.at({ x, y }).y -
							root.getBoundingClientRect().top -
							root.clientTop +
							root.scrollTop,
					) ?? at;
				show();
			},
			onEnd: (isDropped) => {
				if (!isDropped) at = from.indexOf(id);
				show();

				const next = rest.toSpliced(at, 0, id);

				if (next.join('\n') !== from.join('\n')) onChange(next);
				// once the column is drawn with it in its place
				requestAnimationFrame(() =>
					ghost.land(itemOf(id), () => {
						if (last.current === turn) setDraft(null);
					}),
				);
			},
		});
	};

	return {
		order,
		column: {
			ref: (node: HTMLElement | null) => {
				column.current = node;
			},
		},
		item: (id: string) => ({
			[SLIDES]: id,
			'data-lifted': draft?.id === id || undefined,
			'data-sort-id': id,
		}),
		handle: (id: string) => ({
			'data-sort-handle': true,
			onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
				const step = STEPS[event.key];

				if (!step) return;

				event.preventDefault();

				const next = shift(order, id, step);

				if (next === order) return;

				moved.current = id;
				// one that is still landing is where the keyboard says from now on
				last.current++;
				setDraft(null);
				onChange(next);
			},
			onPointerDown: (event: PointerEvent<HTMLElement>) =>
				start(id, event),
		}),
	};
};
