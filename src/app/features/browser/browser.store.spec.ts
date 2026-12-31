import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ipc } from '../../ipc/ipc.ts';
import { configAtom } from '../../store/config.store.ts';
import { EMPTY_WORKSPACE } from '../workspace/tabs.model.ts';
import { workspaceAtom } from '../workspace/workspace.store.ts';
import { browserAvailableAtom, openLink } from './browser.store.ts';

describe('opening a link', () => {
	const store = getDefaultStore();
	const pages = () =>
		store
			.get(workspaceAtom)
			.tabs.flatMap(({ panes }) => panes)
			.map(({ kind, url }) => ({ kind, url }));
	const outside = vi.spyOn(ipc().files, 'openExternal');

	beforeEach(async () => {
		const config = await ipc().configGet();

		outside.mockReset().mockResolvedValue();
		store.set(workspaceAtom, EMPTY_WORKSPACE);
		store.set(browserAvailableAtom, true);
		store.set(configAtom, {
			...config,
			window: { ...config.window, openLinks: 'local' },
		});
	});

	afterEach(() => {
		store.set(workspaceAtom, EMPTY_WORKSPACE);
	});

	test('one of this computer opens in a tab, and only once', () => {
		openLink('http://localhost:5173/');
		openLink('http://localhost:5173/');

		expect(pages()).toStrictEqual([
			{ kind: 'browser', url: 'http://localhost:5173/' },
		]);
		expect(outside).not.toHaveBeenCalled();
	});

	test('the rest opens in the browser of the person', () => {
		openLink('https://example.com/');
		openLink('mailto:a@example.com', { isOther: true });

		expect(pages()).toStrictEqual([]);
		expect(outside.mock.calls).toStrictEqual([
			['https://example.com/'],
			['mailto:a@example.com'],
		]);
	});

	test('with the other key, in the other place', () => {
		openLink('https://example.com/', { isOther: true });
		openLink('http://localhost:5173/', { isOther: true });

		expect(pages()).toStrictEqual([
			{ kind: 'browser', url: 'https://example.com/' },
		]);
		expect(outside).toHaveBeenCalledExactlyOnceWith(
			'http://localhost:5173/',
		);
	});
});
