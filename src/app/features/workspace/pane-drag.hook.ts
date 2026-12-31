import { useSetAtom } from 'jotai';
import { type PointerEvent as ReactPointerEvent } from 'react';
import { pressToDrag } from '../drag/drag-press.ts';
import { giveKeyboard } from '../terminal/terminal-focus.ts';
import { dropCarriedAtom } from '../../layout/layout.store.ts';
import { flyTo } from '../drag/drag-ghost.ts';
import { dockTargetAt, landingBox } from './dock-target.ts';
import { dockAtom, type DockTarget } from './dock.store.ts';
import { type Pane } from './tabs.model.ts';

/**
 * Dragging a pane by its bar. A card with its icon and its name follows the pointer,
 * and the pane it is over shows where it would land: at one of its edges, or in its
 * place; let go there, it moves. Let go over the tabs, it becomes a tab of its own;
 * over a bar, it stays on show in it.
 * Escape, or letting go anywhere else, leaves it where it was.
 *
 * @param pane - the pane
 *
 * @returns the handler of its bar
 */
export const usePaneDrag = (pane: Pane) => {
	const setDock = useSetAtom(dockAtom);
	const drop = useSetAtom(dropCarriedAtom);

	return {
		onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
			// its buttons are pressed, not dragged
			if ((event.target as HTMLElement).closest('button')) return;

			const bar = event.currentTarget;
			const frame = bar.closest('[data-pane-frame]');
			let target: DockTarget | undefined;

			pressToDrag(event, bar, {
				// a terminal cannot be copied without a cost: it steps back instead
				onStart: () => frame?.setAttribute('data-lifted', ''),
				onMove: ({ clientX: x, clientY: y }) => {
					target = dockTargetAt(x, y, { paneId: pane.id }, target);
					setDock({
						label: pane.title,
						paneId: pane.id,
						target,
						x,
						y,
					});
				},
				onEnd: (isDropped) => {
					const box = isDropped && target && landingBox(target);

					if (box)
						flyTo(document.querySelector('[data-dock-card]'), box);
					frame?.removeAttribute('data-lifted');
					setDock(null);
					giveKeyboard(pane.id);

					if (isDropped && target) drop({ paneId: pane.id }, target);
				},
			});
		},
	};
};
