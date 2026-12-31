import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ipc } from '../../../ipc/ipc.ts';
import { acquirePage, disposePage, type PageHost } from './page.registry.ts';

const ROOT = '~/projects/api';
const BASE = 'http://pages.test/k1/';
const HOST: PageHost = {
	onEnd: () => undefined,
	onFind: () => undefined,
	onFocus: () => undefined,
	onKey: () => undefined,
	onLink: () => undefined,
	onZoom: () => undefined,
};

/** Lets what was asked of the core be answered. */
const settle = async () => {
	for (let turn = 0; turn < 8; turn++) await Promise.resolve();
};

/** The window of each frame: the test has no page to load in it, only what it is asked. */
const windows = new WeakMap<object, { postMessage: ReturnType<typeof vi.fn> }>();
const windowOf = (frame: object) => {
	if (!windows.has(frame)) windows.set(frame, { postMessage: vi.fn() });

	return windows.get(frame) as unknown as Window;
};

describe('pages of HTML', () => {
	const place = document.createElement('div');
	const panes: string[] = [];
	/** Whether a file may use the network, for the page that is looked at. */
	let allowed: string[] = [];

	const open = (id: string, file = 'docs/a.html') => {
		panes.push(id);

		const page = acquirePage(id, `${ROOT}/${file}`);
		const show = () =>
			page.show(place, HOST, file, (path) => allowed.includes(path));
		const frame = () => place.querySelector('iframe') as HTMLIFrameElement;
		/** What its frame says, as the bridge of a page does. */
		const say = (said: object) =>
			page.hear(frame().contentWindow, said as Parameters<typeof page.hear>[1]);
		/** The page tells that it is there, and at a file. */
		const arrive = async (at: string, isFollowed = false) => {
			say({ type: 'hello' });
			say({ isFollowed, title: at, type: 'at', url: BASE + at });
			say({ type: 'loaded' });
			await settle();
		};

		return { arrive, frame, page, say, show };
	};

	beforeEach(() => {
		document.body.append(place);
		// nothing is loaded: the addresses are of no server
		const { settings } = (
			globalThis as unknown as {
				happyDOM: { settings: Record<string, boolean> };
			}
		).happyDOM;

		settings.disableIframePageLoading = true;
		settings.handleDisabledFileLoadingAsSuccess = true;
		vi.spyOn(
			HTMLIFrameElement.prototype,
			'contentWindow',
			'get',
		).mockImplementation(function (this: HTMLIFrameElement) {
			return windowOf(this);
		});
		allowed = [];
		vi.spyOn(ipc().pages, 'open').mockImplementation((path) =>
			Promise.resolve({
				base: BASE,
				key: 'k1',
				onlinePolicy: '',
				policy: '',
				root: ROOT,
				url: BASE + path.replace(`${ROOT}/`, ''),
			}),
		);
		vi.spyOn(ipc().pages, 'close').mockResolvedValue(undefined);
		// every file has a version of its own
		vi.spyOn(ipc().pages, 'stamp').mockImplementation((_key, path) =>
			Promise.resolve(`version of ${path}`),
		);
		vi.spyOn(ipc().pages, 'setOnline').mockImplementation(
			(_key, path, isOnline) =>
				Promise.resolve(isOnline ? `version of ${path}` : null),
		);
	});

	afterEach(() => {
		for (const id of panes.splice(0)) disposePage(id);
		place.replaceChildren();
		vi.restoreAllMocks();
	});

	/** Puts a page to sleep as the app does: with more pages out of sight than are kept. */
	const sleep = async (page: ReturnType<typeof open>['page']) => {
		page.hide();

		for (let count = 0; count < 7; count++) {
			const other = open(`other-${count}`, `docs/other-${count}.html`);

			other.show();
			await settle();
			other.page.hide();
		}
	};

	test('one that is opened is loaded once, and not again when it is looked at', async () => {
		const { arrive, frame, page, show } = open('a');

		show();
		await settle();
		expect(frame().src).toBe(`${BASE}docs/a.html`);

		const asked = vi.mocked(
			(frame().contentWindow as Window).postMessage,
		);

		await arrive('docs/a.html');
		await page.refresh();
		expect(asked).not.toHaveBeenCalledWith(
			expect.objectContaining({ does: 'reload' }),
			'*',
		);
		expect(frame().src).toBe(`${BASE}docs/a.html`);
	});

	test('one that slept away from its first file is not loaded twice when it comes back', async () => {
		const { arrive, frame, page, show } = open('a');

		show();
		await settle();
		await arrive('docs/a.html');
		// a link of it led to another file of its folder
		await arrive('docs/b.html', true);
		await sleep(page);
		expect(place.querySelector('iframe')).toBeNull();

		show();
		await settle();
		// it is opened again where it was
		expect(frame().src).toBe(`${BASE}docs/b.html`);
		expect(ipc().pages.stamp).toHaveBeenLastCalledWith('k1', 'docs/b.html');

		const asked = vi.mocked(
			(frame().contentWindow as Window).postMessage,
		);

		await arrive('docs/b.html');
		// what follows its file looks at it every so often
		await page.refresh();
		expect(asked).not.toHaveBeenCalledWith(
			expect.objectContaining({ does: 'reload' }),
			'*',
		);
		expect(frame().src).toBe(`${BASE}docs/b.html`);
	});

	test('the file it comes back to has its leave before it loads, not after', async () => {
		const { arrive, frame, page, show } = open('a');

		show();
		await settle();
		await arrive('docs/a.html');
		await arrive('docs/b.html', true);
		// the person let that file use the network
		allowed = ['docs/b.html'];
		await sleep(page);
		vi.mocked(ipc().pages.setOnline).mockClear();

		show();
		await settle();
		expect(ipc().pages.setOnline).toHaveBeenCalledWith(
			'k1',
			'docs/b.html',
			true,
		);
		expect(page.state.isOnline).toBe(true);

		const asked = vi.mocked(
			(frame().contentWindow as Window).postMessage,
		);

		vi.mocked(ipc().pages.setOnline).mockClear();
		await arrive('docs/b.html');
		await page.refresh();
		expect(ipc().pages.setOnline).not.toHaveBeenCalled();
		expect(asked).not.toHaveBeenCalledWith(
			expect.objectContaining({ does: 'reload' }),
			'*',
		);
	});

	test('an answer that comes after it went elsewhere is not taken for where it is', async () => {
		const { arrive, frame, page, show } = open('a');

		show();
		await settle();
		await arrive('docs/a.html');

		let answer: (stamp: string) => void = () => undefined;

		vi.mocked(ipc().pages.stamp).mockImplementationOnce(
			() =>
				new Promise((done) => {
					answer = done;
				}),
		);

		const asked = vi.mocked(
			(frame().contentWindow as Window).postMessage,
		);
		const looking = page.refresh();

		// it goes to another file before the core answers about the first
		await arrive('docs/b.html', true);
		answer('another version of docs/a.html');
		await looking;
		await page.refresh();
		expect(asked).not.toHaveBeenCalledWith(
			expect.objectContaining({ does: 'reload' }),
			'*',
		);
	});
});
