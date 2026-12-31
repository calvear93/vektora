import { atom } from 'jotai';
import { showItemAtom } from '../../layout/layout.store.ts';
import { openTab } from '../api/client/api-tabs.model.ts';
import { changeOpenAtom } from '../api/client/api.store.ts';
import { giveKeyboard, letKeyboardGo } from '../terminal/terminal-focus.ts';
import {
	activePaneAtom,
	focusPaneAtom,
	openDocumentAtom,
	workspaceAtom,
} from '../workspace/workspace.store.ts';
import {
	goInto,
	NO_VISITS,
	placeAt,
	placesOf,
	type Visit,
	visitKey,
	visitOf,
	type VisitTrail,
} from './visits.model.ts';

/** The places the person went through in this window, while the app is open. */
const trailAtom = atom<VisitTrail>(NO_VISITS);

const paneIdsAtom = atom(
	(get) =>
		new Set(
			get(workspaceAtom).tabs.flatMap(({ panes }) =>
				panes.map(({ id }) => id),
			),
		),
);

/** Where the pane that takes the keys is; nothing with no tab. */
export const hereAtom = atom((get) => {
	const pane = get(activePaneAtom);

	return pane && visitOf(pane);
});

/** Whether there is somewhere to go back to, and on to. */
export const visitWaysAtom = atom((get) => {
	const trail = get(trailAtom);
	const panes = get(paneIdsAtom);

	return {
		back: placeAt(trail, -1, panes) !== undefined,
		forward: placeAt(trail, 1, panes) !== undefined,
	};
});

/** The places there are to choose from, the current one first. */
export const visitPlacesAtom = atom((get) => {
	const trail = get(trailAtom);

	return placesOf(trail, get(paneIdsAtom)).map((index) => ({
		index,
		isHere: index === trail.at,
		visit: trail.visits[index]!,
	}));
});

/** Notes that the person is somewhere: `isPassing` when they only pressed something in it. */
export const visitAtom = atom(
	null,
	(get, set, visit: Visit, isPassing?: boolean) => {
		set(trailAtom, goInto(get(trailAtom), visit, isPassing));
	},
);

/** What takes the keyboard in a part of the window: what is written or gone through first. */
const TAKERS = [
	'[contenteditable="true"]',
	'[role="tree"] [tabindex="0"]',
	'[tabindex="0"], textarea, input',
	'button:enabled',
];

/** Where a pane is drawn. */
const frameOf = (id: string) => `[data-pane-frame="${CSS.escape(id)}"]`;

/** How many frames a part of the window that just opened has to be drawn. */
const FRAMES = 30;

/** Gives the keyboard to a part of the window. */
const focusIn = (place: string) => {
	const tryIt = (left: number) => {
		const part = document.querySelector(place);

		for (const selector of TAKERS)
			for (const taker of part?.querySelectorAll<HTMLElement>(selector) ??
				[]) {
				taker.focus({ preventScroll: true });
				// one that is hidden does not take it
				if (document.activeElement === taker) return;
			}

		if (left > 0) requestAnimationFrame(() => tryIt(left - 1));
	};

	letKeyboardGo();
	requestAnimationFrame(() => tryIt(FRAMES));
};

/** Goes to a place of the trail, which keeps what is before it and after it. */
export const goToVisitAtom = atom(null, (get, set, index: number) => {
	const trail = get(trailAtom);
	const visit = trail.visits[index];

	if (!visit) return;

	// where it is, first: what follows tells of the place, and finds it there
	set(trailAtom, { at: index, visits: trail.visits });

	if ('view' in visit) {
		set(showItemAtom, visit.view);
		focusIn(`[data-bar-half][data-view="${visit.view}"]`);

		return;
	}

	const panes = get(workspaceAtom).tabs.flatMap((tab) => tab.panes);
	const own = panes.find(({ id }) => id === visit.paneId);
	// a pane that only looks at files may have another one by now
	const pane =
		own && !visit.request && visitKey(visitOf(own)) !== visitKey(visit)
			? undefined
			: own;

	if (!pane) {
		const path = visit.request?.path ?? visit.path;

		if (!path) return;

		set(openDocumentAtom, { isPreview: true, path });

		// opened again, it is in another pane
		const opened = get(activePaneAtom);

		if (opened) focusIn(frameOf(opened.id));

		return;
	}

	set(focusPaneAtom, pane.id);
	if (visit.request) {
		const request = { ...visit.request, isPreview: true };

		set(changeOpenAtom, {
			change: (open) => openTab(open, request),
			paneId: pane.id,
		});
	}
	if (pane.kind === 'terminal' || pane.kind === 'agent')
		giveKeyboard(pane.id);
	else focusIn(frameOf(pane.id));
});

/** Goes back to the place before, or on to the one after. */
export const stepVisitAtom = atom(null, (get, set, by: -1 | 1) => {
	const next = placeAt(get(trailAtom), by, get(paneIdsAtom));

	if (next !== undefined) set(goToVisitAtom, next);
});
