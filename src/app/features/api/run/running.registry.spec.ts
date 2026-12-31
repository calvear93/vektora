import { afterEach, expect, test, vi } from 'vitest';
import { createBrowserIpc } from '../../../ipc/ipc.browser.ts';
import { setIpc } from '../../../ipc/ipc.ts';
import { endRunsOf, hasRuns, noteRun } from './running.registry.ts';

afterEach(() => setIpc());

test('a pane that closes stops the collections its tabs were running', () => {
	const bridge = createBrowserIpc();
	const cancel = vi.spyOn(bridge.collections, 'cancel').mockResolvedValue();
	const pane = { api: { tabs: [{ id: 'one' }, { id: 'two' }] } };

	setIpc(bridge);
	expect(hasRuns(pane)).toBe(false);

	noteRun('two', 'run 1');
	noteRun('other', 'run 2');
	expect(hasRuns(pane)).toBe(true);
	expect(hasRuns({})).toBe(false);

	endRunsOf(pane);
	expect(cancel.mock.calls).toStrictEqual([['run 1']]);
	expect(hasRuns(pane)).toBe(false);

	// one that ended by itself is not there to stop
	noteRun('other', undefined);
	endRunsOf({ api: { tabs: [{ id: 'other' }] } });
	expect(cancel).toHaveBeenCalledTimes(1);
});
