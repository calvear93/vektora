import { useStore } from 'jotai';
import { type PointerEvent as ReactPointerEvent } from 'react';
import { type Ghost, liftGhost } from '../../features/drag/drag-ghost.ts';
import { pressToDrag } from '../../features/drag/drag-press.ts';
import { dockTargetAt } from '../../features/workspace/dock-target.ts';
import {
	dockAtom,
	type DockTarget,
} from '../../features/workspace/dock.store.ts';
import {
	MAX_PANES,
	type Tab,
	tabTitle,
} from '../../features/workspace/tabs.model.ts';
import { workspaceAtom } from '../../features/workspace/workspace.store.ts';
import { type ViewId } from '../layout.model.ts';
import {
	type Carried,
	dropCarriedAtom,
	placeInBarAtom,
	undockTabAtom,
} from '../layout.store.ts';

/** What is dragged from a bar: a view with its name, or a tab taken to it. */
export type BarThing = { label: string; view: ViewId } | { tab: Tab };

/**
 * Dragging what is in a bar, or a view by its icon: it follows the pointer, and each
 * place it can go to shows itself. A tab goes to another bar, among the tabs, or onto
 * a pane; a view, to another bar. Escape, or letting go anywhere else, takes it back.
 *
 * @returns what starts the drag, from the press and what is lifted
 */
export const useBarDrag = () => {
	const store = useStore();

	return (
		event: ReactPointerEvent<HTMLElement>,
		lifted: HTMLElement,
		thing: BarThing,
	) => {
		const isTab = 'tab' in thing;
		const carried: Carried = isTab
			? { paneId: thing.tab.activePaneId }
			: { view: thing.view };
		const item = isTab ? thing.tab.id : thing.view;
		const start = { x: event.clientX, y: event.clientY };
		let ghost: Ghost;
		let target: DockTarget | undefined;

		/** Whether it can be let go there. */
		const fits = (at: DockTarget | undefined) => {
			if (typeof at === 'object' && 'side' in at) return true;
			if (!isTab || at === undefined) return false;
			// a tab of several panes stays whole: it does not go into another one
			if (typeof at !== 'object') return at === 'tabs';

			const onto = store
				.get(workspaceAtom)
				.tabs.find(({ panes }) =>
					panes.some(({ id }) => id === at.paneId),
				);

			return (
				thing.tab.panes.length === 1 &&
				onto !== undefined &&
				onto.panes.length < MAX_PANES
			);
		};

		pressToDrag(event, lifted, {
			onStart: () => {
				ghost = liftGhost(lifted, start, { maxWidth: 240 });
			},
			onMove: ({ clientX: x, clientY: y }) => {
				const at = dockTargetAt(
					x,
					y,
					{
						item,
						...('paneId' in carried && { paneId: carried.paneId }),
					},
					target,
				);

				target = fits(at) ? at : undefined;
				ghost.move({ x, y });
				store.set(dockAtom, {
					...carried,
					hasGhost: true,
					label: isTab ? tabTitle(thing.tab) : thing.label,
					target,
					x,
					y,
				});
			},
			onEnd: (isDropped) => {
				store.set(dockAtom, null);

				if (!isDropped || !target) return void ghost.land(lifted);

				ghost.land(null);

				// a tab of several panes goes whole, to a bar or back among the tabs:
				// carried by one of its panes, it would be taken apart
				const isWhole = isTab && thing.tab.panes.length > 1;

				if (isWhole && typeof target === 'object' && 'side' in target)
					void store.set(placeInBarAtom, {
						...target,
						item: thing.tab.id,
					});
				else if (isWhole && target === 'tabs')
					store.set(undockTabAtom, thing.tab.id);
				else store.set(dropCarriedAtom, carried, target);
			},
		});
	};
};
