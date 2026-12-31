import { ipc } from '../../../ipc/ipc.ts';

/** The runs of collections that go on, by the tab of the client they are in. */
const running = new Map<string, string>();

/**
 * Notes the run a tab of the client has, or that it has none any more.
 *
 * @param tabId - the tab
 * @param runId - its run; nothing once it ended
 */
export const noteRun = (tabId: string, runId: string | undefined) => {
	if (runId === undefined) running.delete(tabId);
	else running.set(tabId, runId);
};

/**
 * Whether a pane of the client has a collection running.
 *
 * @param pane - the pane
 * @param pane.api - what it has open
 * @param pane.api.tabs - its tabs
 *
 * @returns whether closing it would cut a run short
 */
export const hasRuns = (pane: { api?: { tabs: readonly { id: string }[] } }) =>
	pane.api?.tabs.some(({ id }) => running.has(id)) ?? false;

/**
 * Stops the runs of a pane that closes: nobody would see what they give, and they would
 * go on sending requests.
 *
 * @param pane - the pane
 * @param pane.api - what it has open
 * @param pane.api.tabs - its tabs
 */
export const endRunsOf = (pane: {
	api?: { tabs: readonly { id: string }[] };
}) => {
	for (const { id } of pane.api?.tabs ?? []) {
		const runId = running.get(id);

		if (runId === undefined) continue;

		running.delete(id);
		void ipc()
			.collections.cancel(runId)
			.catch(() => undefined);
	}
};
