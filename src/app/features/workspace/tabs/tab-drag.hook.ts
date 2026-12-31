import { useStore } from 'jotai';
import { type PointerEvent as ReactPointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type CarriedTab } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import {
	dropCarriedAtom,
	placeInBarAtom,
} from '../../../layout/layout.store.ts';
import { type Ghost, liftGhost } from '../../drag/drag-ghost.ts';
import { type Anchor, nearestPlace } from '../../drag/drag-place.model.ts';
import { pressToDrag } from '../../drag/drag-press.ts';
import { scrollAtEnds } from '../../drag/drag-scroll.ts';
import { layoutPoint } from '../../drag/slide.hook.ts';
import { giveKeyboard, keepKeyboard } from '../../terminal/terminal-focus.ts';
import { type Dock, dockAtom, type DockTarget } from '../dock.store.ts';
import { dockTargetAt, landingBox } from '../dock-target.ts';
import { moveTabToWindowAtom } from '../tab-transfer.store.ts';
import { MAX_PANES, newGroup, tabSections, tabTitle } from '../tabs.model.ts';
import {
	activePaneAtom,
	focusTabAtom,
	editingGroupAtom,
	workspaceAtom,
} from '../workspace.store.ts';
import {
	dropDraggedAtom,
	shownWorkspaceAtom,
	type TabDrag,
	tabDragAtom,
} from './tab-drag.store.ts';
import { inkOf } from './carried-ink.ts';
import { alongBar, elementOf, spansIn } from './bar-spans.ts';
import {
	type BarMeasure,
	groupAnchors,
	placeAt,
	type TabHit,
} from './tab-place.model.ts';

/** How far from its strip a dragged tab is taken before it leaves the window. */
const DETACH_FROM = 48;

/** How far from the strip a tab over a pane is already on its way to it. */
const DOCK_FROM = 14;

/** How often the other windows are told a tab is over them, in milliseconds. */
const HOVER_EVERY = 50;

/** How long a tab is held on another before the two would make a group. */
const JOIN_AFTER = 250;

/** How long it is held on a folded group before it opens. */
const OPEN_AFTER = 500;

const isOutside = ({ clientX, clientY }: PointerEvent) =>
	clientX < 0 ||
	clientY < 0 ||
	clientX >= window.innerWidth ||
	clientY >= window.innerHeight;

/** Whether two values of a drag are the same: a place is told by what it says. */
const isSame = (one: unknown, other: unknown) =>
	one === other ||
	(typeof one === 'object' &&
		typeof other === 'object' &&
		JSON.stringify(one) === JSON.stringify(other));

/** Tells the other windows what is carried, or that nothing is any more. */
const tellHover = (tab: CarriedTab | null) =>
	ipc()
		.tabHover(tab)
		.catch(() => null);

/**
 * Dragging a tab, or a whole group by its name, with the pointer: it follows the
 * pointer, and the others make room for it as it goes. Held on another tab, the two
 * are shown as the group they would make; held on a folded group, it opens. Taken away from the strip, a tab
 * leaves it: over a bar it stays on show in it; over a pane of the tab on show it
 * lands there, at the edge the pointer is near (a tab of one pane, and a tab with room for it); dropped on another
 * window of the app it goes there, and outside the window it gets one of its own.
 * Nothing changes until it is let go, and Escape leaves all as it was.
 *
 * @param axis - the direction the tabs are laid out in
 *
 * @returns the handler of the element that holds the tabs
 */
export const useTabDrag = (axis: 'x' | 'y') => {
	const store = useStore();
	const { docking: texts, tabs: names } = useAppTexts();

	/**
	 * Where a tab taken off its strip would land: in a bar, or on the tab on show.
	 * There, only a tab of one pane lands, and only on a tab that has room for it.
	 */
	const landing = (
		id: string,
		event: PointerEvent,
		last?: DockTarget,
	): Dock | undefined => {
		const { tabs } = store.get(workspaceAtom);
		const tab = tabs.find((other) => other.id === id);

		if (!tab) return undefined;

		const carried: Dock = {
			hasGhost: true,
			label: tabTitle(tab),
			paneId: tab.activePaneId,
			x: event.clientX,
			y: event.clientY,
		};

		if (isOutside(event)) return { ...carried, target: 'window' };

		const target = dockTargetAt(
			event.clientX,
			event.clientY,
			{ item: id, paneId: carried.paneId },
			last,
		);

		if (typeof target === 'object' && 'side' in target)
			return { ...carried, target };
		if (tab.panes.length !== 1) return carried;

		const onto =
			typeof target === 'object'
				? tabs.find(({ panes }) =>
						panes.some(
							({ id: paneId }) => paneId === target.paneId,
						),
					)
				: undefined;

		return onto && onto.panes.length < MAX_PANES
			? { ...carried, target }
			: carried;
	};

	const start = (
		event: ReactPointerEvent<HTMLElement>,
		strip: HTMLElement,
		{ id, kind }: Pick<TabDrag, 'id' | 'kind'>,
	) => {
		let ghost: Ghost;
		let anchors: Array<Anchor<number>> = [];
		let last: PointerEvent;
		let isLeaving = false;
		let isTold = false;
		let toldAt = 0;
		let dock: Dock | undefined;
		let carried: CarriedTab | undefined;
		/** Drawn over the whole screen by the core: the one of the page is not needed. */
		let isDrawnOutside = false;
		let held: string | undefined;
		let holding: ReturnType<typeof setTimeout> | undefined;

		const show = (change: Partial<TabDrag>) => {
			const current = store.get(tabDragAtom);

			// drawn at once: the next place is read from the bar as it is on the page
			if (
				!current ||
				Object.entries(change).some(
					([key, value]) => !isSame(current[key as never], value),
				)
			)
				flushSync(() =>
					store.set(tabDragAtom, {
						id,
						kind,
						...current,
						...change,
					} as TabDrag),
				);
		};
		const release = () => {
			clearTimeout(holding);
			held = undefined;
		};
		/** Says what letting go here would do, when it is more than a new place. */
		const hint = () => {
			const drag = store.get(tabDragAtom);
			const { groups, tabs } = store.get(workspaceAtom);

			if (drag?.kind !== 'tab') return store.set(dockAtom, null);

			const from = tabs.find((tab) => tab.id === id)?.groupId;
			const into = drag.into ?? drag.place?.groupId;
			const group =
				into === from
					? undefined
					: groups.find((other) => other.id === into);

			// the bars show themselves from the start: they are places for it
			store.set(dockAtom, {
				hasGhost: true,
				hint: drag.joins ? texts.join : group && texts.addTo(group.name),
				label: '',
				x: last.clientX,
				y: last.clientY,
			});
		};
		/** The group it would make with a tab, as it is shown before it is let go. */
		const joining = (onto: string) => {
			const workspace = store.get(workspaceAtom);

			return {
				group: newGroup(
					workspace,
					names.groupName(workspace.groups.length + 1),
				),
				onto,
			};
		};
		/** Held on a tab the two would make a group, and on a folded group it opens. */
		const hold = (over: TabHit['over']) => {
			const isFile = Boolean(
				store.get(workspaceAtom).tabs.find((tab) => tab.id === id)
					?.parentId,
			);
			const on =
				over?.kind === 'tab' && isFile ? undefined : over && over.id;

			if (on === held) return;

			release();
			held = on;
			show({
				into: over?.kind === 'group' ? on : undefined,
				joins: undefined,
			} as Partial<TabDrag>);
			if (!on || !over) return;

			const { kind: what } = over;

			holding = setTimeout(
				() => {
					show(
						(what === 'tab'
							? { joins: joining(on) }
							: { opened: on }) as Partial<TabDrag>,
					);
					hint();
				},
				what === 'tab' ? JOIN_AFTER : OPEN_AFTER,
			);
		};
		const place = () => {
			if (kind === 'group') {
				const corner = ghost.at({ x: last.clientX, y: last.clientY });

				show({
					place: nearestPlace(anchors, alongBar(strip, axis, corner)),
				});

				return;
			}

			const drag = store.get(tabDragAtom);
			const { over, place: to } = placeAt(
				tabSections(store.get(shownWorkspaceAtom)),
				alongBar(strip, axis, { x: last.clientX, y: last.clientY }),
				spansIn(strip, axis),
				id,
				drag?.kind === 'tab' ? drag.joins : undefined,
			);

			if (to) show({ place: to });
			hold(over);
		};
		const scroll = scrollAtEnds(strip, axis, place);
		const hush = () => {
			if (isTold) void tellHover(null);
			isTold = false;
			isDrawnOutside = false;
			ghost.hide(false);
		};

		/** Has it slide to its place in the bar, and shows it there. */
		const settle = () => {
			const settled = store.get(tabDragAtom);

			// once the bar is drawn with it in its place
			requestAnimationFrame(() =>
				ghost.land(elementOf(strip, id), () => {
					// another may be being dragged by now
					if (store.get(tabDragAtom) === settled)
						store.set(tabDragAtom, null);
				}),
			);
		};
		/** It left the bar: there is no place in it to go back to. */
		const leave = (onto?: DockTarget) => {
			const box = onto && landingBox(onto);

			ghost.land(box && { getBoundingClientRect: () => box });
			store.set(tabDragAtom, null);
		};

		pressToDrag(event, strip, {
			onStart: (move) => {
				const element = elementOf(strip, id)!;
				const sections = tabSections(store.get(workspaceAtom));
				const spanOf = (of: string) => {
					const found = elementOf(strip, of);

					if (!found) return undefined;

					const { x, y } = layoutPoint(found, strip);

					return axis === 'x'
						? { size: found.offsetWidth, start: x }
						: { size: found.offsetHeight, start: y };
				};
				const look = getComputedStyle(element.parentElement!);
				const measure: BarMeasure = {
					gap:
						Number.parseFloat(
							axis === 'x' ? look.columnGap : look.rowGap,
						) || 0,
					lifted: spanOf(id)!,
					spanOf,
				};

				if (kind === 'group')
					anchors = groupAnchors(sections, id, measure);
				else {
					const tab = store
						.get(workspaceAtom)
						.tabs.find((other) => other.id === id);

					carried = tab && {
						color: tab.color,
						hints: { other: texts.window, own: texts.newWindow },
						icon: tab.icon,
						ink: inkOf(element),
						label: tabTitle(tab),
					};
				}
				ghost = liftGhost(element, {
					x: event.clientX,
					y: event.clientY,
				});
				last = move;
				store.set(tabDragAtom, { id, kind });
			},
			onMove: (move) => {
				last = move;
				ghost.move({ x: move.clientX, y: move.clientY });

				const bar = strip.getBoundingClientRect();
				// how far the pointer is from the strip, across it
				const away =
					axis === 'x'
						? Math.max(
								bar.top - move.clientY,
								move.clientY - bar.bottom,
							)
						: Math.max(
								bar.left - move.clientX,
								move.clientX - bar.right,
							);

				// a group stays among the tabs, wherever the pointer goes
				isLeaving =
					kind === 'tab' &&
					(away > DETACH_FROM ||
						(away > DOCK_FROM &&
							Boolean(
								document
									.elementFromPoint(
										move.clientX,
										move.clientY,
									)
									?.closest(
										'[data-area="shell"], [data-bar-button]',
									),
							)));

				if (!isLeaving) {
					hush();
					dock = undefined;
					show({ isLeaving });
					place();
					hint();
					scroll.to(axis === 'x' ? move.clientX : move.clientY);

					return;
				}

				scroll.to(null);
				release();
				show({
					isLeaving,
					into: undefined,
					joins: undefined,
					opened: undefined,
					place: undefined,
				} as Partial<TabDrag>);
				dock = landing(id, move, dock?.target);

				const isOut = isDrawnOutside && isOutside(move);

				ghost.hide(isOut);
				store.set(dockAtom, isOut ? null : (dock ?? null));
				// the window under the pointer shows that the tab can be dropped there
				if (
					carried &&
					(!isTold || move.timeStamp - toldAt > HOVER_EVERY)
				) {
					isTold = true;
					toldAt = move.timeStamp;
					void (async (tab) => {
						const told = await tellHover(tab);

						if (isTold) isDrawnOutside = told?.isDrawn ?? false;
					})(carried);
				}
			},
			onEnd: (isDropped) => {
				const target =
					isDropped && isLeaving ? dock?.target : undefined;
				const active = store.get(activePaneAtom);
				const drag = store.get(tabDragAtom);
				const joins = drag?.kind === 'tab' ? drag.joins : undefined;
				// the window it goes to keeps the place it shows until it gets there
				const isGoing = isDropped && isLeaving && target === 'window';

				release();
				scroll.stop();
				if (!isGoing) hush();
				store.set(dockAtom, null);
				// what was dragged held the focus: the terminal takes it back
				if (active) giveKeyboard(active.id);

				if (!isDropped) {
					show({
						isLeaving: false,
						into: undefined,
						joins: undefined,
						opened: undefined,
						place: undefined,
					} as Partial<TabDrag>);
					settle();
				} else if (!isLeaving && joins) {
					store.set(dropDraggedAtom);
					// its name is written next: the keyboard stays there
					store.set(focusTabAtom, id);
					store.set(editingGroupAtom, joins.group.id);
					show({
						joins: undefined,
						place: undefined,
					} as Partial<TabDrag>);
					settle();
				} else if (!isLeaving) {
					store.set(dropDraggedAtom);
					// a press that slips is a drag to the same place: as in a browser,
					// the tab that was taken is the one that is shown
					if (kind === 'tab') {
						const taken = store
							.get(workspaceAtom)
							.tabs.find((tab) => tab.id === id);

						store.set(focusTabAtom, id);
						if (taken) giveKeyboard(taken.activePaneId);
					}
					show({
						into: undefined,
						opened: undefined,
						place: undefined,
					} as Partial<TabDrag>);
					settle();
				} else if (typeof target === 'object' && dock?.paneId) {
					// let go over a pane or a bar, it lands there: it does not leave the
					// window
					leave(target);
					// a tab of several panes goes whole to a bar
					if ('side' in target)
						void store.set(placeInBarAtom, { ...target, item: id });
					else
						store.set(
							dropCarriedAtom,
							{ paneId: dock.paneId },
							target,
						);
				} else
					void (async () => {
						const { label } = ipc().window;
						// read by the core: the pointer may be outside this window
						const over = await ipc()
							.window.at()
							.catch(() => label);

						// dropped back on its own window, it stays
						if (over === label) {
							hush();
							show({ isLeaving: false });
							settle();
						} else {
							leave();
							await store.set(moveTabToWindowAtom, {
								tabId: id,
								target: over ?? undefined,
							});
							hush();
						}
					})();
			},
		});
	};

	return {
		onMouseDown: keepKeyboard,
		onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
			const target = event.target as HTMLElement;
			const group = target.closest<HTMLElement>('[data-group-id]');
			// a press on its close button, or in its name while written, is not a drag
			const tab = target
				.closest('[role="tab"]')
				?.closest<HTMLElement>('[data-tab-id]');

			if (group)
				start(event, event.currentTarget, {
					id: group.dataset.groupId!,
					kind: 'group',
				});
			else if (tab)
				start(event, event.currentTarget, {
					id: tab.dataset.tabId!,
					kind: 'tab',
				});
		},
	};
};
