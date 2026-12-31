import { type TabHover } from '../../../ipc/ipc.model.ts';
import { isTabColor, tabSections, type Workspace } from '../tabs.model.ts';
import { alongBar, spansIn } from './bar-spans.ts';
import { INCOMING, type IncomingTab } from './tab-drag.store.ts';
import { placeAt } from './tab-place.model.ts';

/**
 * The tab of another window that is over this one, and where among its tabs it would
 * go: as if it were dragged here.
 *
 * @param hover - what the core tells
 * @param shown - the tabs as the bar shows them now
 * @param last - where it was until now
 *
 * @returns the tab; nothing when it is over another window, or none
 */
export const incomingAt = (
	{ tab, x, y }: TabHover,
	shown: Workspace,
	last: IncomingTab | null,
): IncomingTab | null => {
	if (!tab) return null;

	const { icon, label } = tab;
	const color = isTabColor(tab.color) ? tab.color : undefined;
	const bar = document.querySelector<HTMLElement>('[data-tab-bar]');
	// the core tells it in the pixels of the screen
	const point = {
		x: x / window.devicePixelRatio,
		y: y / window.devicePixelRatio,
	};
	const box = bar?.getBoundingClientRect();
	const isOver =
		box &&
		point.x >= box.left &&
		point.x < box.right &&
		point.y >= box.top &&
		point.y < box.bottom;

	if (!bar || !isOver) return { color, icon, label };

	const axis = bar.dataset.tabBar === 'x' ? 'x' : 'y';
	const { place } = placeAt(
		tabSections(shown),
		alongBar(bar, axis, point),
		spansIn(bar, axis),
		INCOMING,
	);

	return { color, icon, label, place: place ?? last?.place };
};
