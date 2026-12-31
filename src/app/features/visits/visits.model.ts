import { type ViewId } from '../../layout/layout.model.ts';
import { type ApiTab } from '../api/client/api-tabs.model.ts';
import { activeTab } from '../api/client/api-tabs.model.ts';
import { isDraft, type Pane } from '../workspace/tabs.model.ts';

/** Somewhere the person was: a pane and what it had on show, or a view of the bars. */
export type Visit =
	| {
			paneId: string;
			/** The file it had on show: it can be opened again once it is closed. */
			path?: string;
			/** What it had on show of the HTTP client. */
			request?: ApiTab;
	  }
	| { view: ViewId };

/** The places that were gone to, and the one that is at. */
export interface VisitTrail {
	at: number;
	visits: readonly Visit[];
	/** Whether the last one was only passed by: the next place takes its place. */
	isPassing?: boolean;
}

export const NO_VISITS: VisitTrail = { at: -1, visits: [] };

/** How many places are kept. */
const KEPT = 60;

/**
 * What tells a place from another. A file is the same one whatever pane it is in, since
 * it may be opened again in another.
 *
 * @param visit - the place
 *
 * @returns its key
 */
export const visitKey = (visit: Visit) => {
	if ('view' in visit) return `view:${visit.view}`;

	const { paneId, path, request } = visit;

	if (request)
		return `request:${request.kind}:${request.index}:${request.path.toLowerCase()}`;

	return path ? `file:${path.toLowerCase()}` : `pane:${paneId}`;
};

/**
 * Where a pane is, with what it has on show.
 *
 * @param pane - the pane
 *
 * @returns the place
 */
export const visitOf = (pane: Pane): Visit => {
	const request =
		pane.kind === 'http' && pane.api ? activeTab(pane.api) : undefined;

	return {
		paneId: pane.id,
		...(request && { request }),
		...(pane.kind === 'document' &&
			pane.document && { path: pane.document.path }),
	};
};

/**
 * A trail once somewhere else is gone to: what was ahead is gone, as in a browser.
 *
 * @param trail - the trail
 * @param visit - the place
 * @param isPassing - whether it is only passed by, on the way to another
 *
 * @returns the trail; the same one when it is where it already was
 */
export const goInto = (
	trail: VisitTrail,
	visit: Visit,
	isPassing = false,
): VisitTrail => {
	const here = trail.visits[trail.at];

	if (here && visitKey(here) === visitKey(visit))
		return trail.isPassing && !isPassing
			? { ...trail, isPassing: undefined }
			: trail;

	const before = trail.visits.slice(
		0,
		trail.isPassing ? trail.at : trail.at + 1,
	);
	const last = before.at(-1);
	const next =
		last && visitKey(last) === visitKey(visit)
			? before
			: [...before, visit];
	const visits = next.slice(-KEPT);

	return {
		at: visits.length - 1,
		visits,
		...(isPassing && next !== before && { isPassing }),
	};
};

/**
 * Whether a place can be gone to: a view always, a pane while it is there, and a file or
 * a request that was closed by opening it again. What ran and is gone is not started.
 *
 * @param visit - the place
 * @param panes - the ids of the panes there are
 *
 * @returns whether it can
 */
export const isReachable = (visit: Visit, panes: ReadonlySet<string>) => {
	if ('view' in visit || panes.has(visit.paneId)) return true;

	const path = visit.request?.path ?? visit.path;

	return path !== undefined && !isDraft(path);
};

/**
 * Where back, or on, leads: the nearest place that way that is another one and can be
 * gone to.
 *
 * @param trail - the trail
 * @param by - back or on
 * @param panes - the ids of the panes there are
 *
 * @returns the place in the trail; nothing when there is nowhere to go
 */
export const placeAt = (
	{ at, visits }: VisitTrail,
	by: -1 | 1,
	panes: ReadonlySet<string>,
): number | undefined => {
	const here = visits[at] && visitKey(visits[at]);

	for (let next = at + by; visits[next]; next += by)
		if (visitKey(visits[next]) !== here && isReachable(visits[next], panes))
			return next;

	return undefined;
};

/**
 * The places to choose from, the last one first and each one once.
 *
 * @param trail - the trail
 * @param panes - the ids of the panes there are
 * @param count - how many at most
 *
 * @returns their places in the trail
 */
export const placesOf = (
	{ at, visits }: VisitTrail,
	panes: ReadonlySet<string>,
	count = 15,
): number[] => {
	const seen = new Set<string>();

	return visits
		.map((_, index) => index)
		.toReversed()
		.toSorted((one, other) => Number(other === at) - Number(one === at))
		.filter((index) => {
			const visit = visits[index]!;
			const key = visitKey(visit);

			if (seen.has(key) || !isReachable(visit, panes)) return false;

			seen.add(key);

			return true;
		})
		.slice(0, count);
};
