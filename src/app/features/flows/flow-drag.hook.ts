import { type PointerEvent, useState } from 'react';
import { type FlowStep } from '../../ipc/ipc.model.ts';
import { type Ghost, liftGhost } from '../drag/drag-ghost.ts';
import { pressToDrag } from '../drag/drag-press.ts';
import { type StepPlace } from './flow.model.ts';

/** Something dragged over the graph: a step of it, or one to add. */
export interface FlowDragItem {
	/** The step that moves, for one of the graph. */
	stepId?: string;
	label: string;
	/** The step to add, for one dragged from the palette. */
	step?: Partial<FlowStep>;
}

export interface FlowDrag {
	item: FlowDragItem;
	/** The place the pointer is over, as its element names it. */
	target: string | null;
}

/**
 * The place an element of the graph stands for.
 *
 * @param target - `stage:2` (beside the steps of a stage) or `before:2` (a stage of
 * its own before that one)
 *
 * @returns the place; nothing for something else
 */
export const placeOf = (target: string | null): StepPlace | undefined => {
	const [kind, index] = (target ?? '').split(':');
	const at = Number(index);

	if (!Number.isInteger(at) || index === '') return undefined;
	if (kind === 'stage') return { stage: at };

	return kind === 'before' ? { before: at } : undefined;
};

const targetAt = (x: number, y: number) =>
	document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-flow-drop]')
		?.dataset.flowDrop ?? null;

/**
 * Dragging steps over the graph of a flow: onto a stage to run beside its steps,
 * between two stages for a stage of its own. The card follows the pointer. Escape, or
 * letting go anywhere else, changes nothing.
 *
 * @param isLocked - nothing can be dragged: the flow is running
 * @param onDrop - told what was dropped, and where
 *
 * @returns what is dragged now, and how a drag starts
 */
export const useFlowDrag = (
	isLocked: boolean,
	onDrop: (item: FlowDragItem, place: StepPlace) => void,
) => {
	const [drag, setDrag] = useState<FlowDrag | null>(null);
	const start =
		(item: FlowDragItem) => (event: PointerEvent<HTMLElement>) => {
			if (isLocked) return;
			// its menu and its buttons are pressed, not dragged
			if ((event.target as Element).closest('[data-no-drag]')) return;

			const card = event.currentTarget;
			let target: string | null = null;
			let ghost: Ghost;

			// the page hears the pointer: the card may be drawn again while it moves
			pressToDrag(event, document.documentElement, {
				onStart: () => {
					ghost = liftGhost(card, {
						x: event.clientX,
						y: event.clientY,
					});
				},
				onMove: ({ clientX: x, clientY: y }) => {
					ghost.move({ x, y });
					target = targetAt(x, y);
					setDrag((current) =>
						current && current.target === target
							? current
							: { item, target },
					);
				},
				onEnd: (isDropped) => {
					const place = isDropped ? placeOf(target) : undefined;

					setDrag(null);
					if (place) {
						ghost.land(null);
						onDrop(item, place);
					} else ghost.land(card);
				},
			});
		};

	return { drag, start };
};
