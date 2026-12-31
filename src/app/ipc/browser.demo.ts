import {
	type BrowserAsk,
	type BrowserBridge,
	type BrowserState,
} from './ipc.model.ts';

/**
 * The pages of the demo: there are none, but what is asked of them is kept
 * (`__vektoraPages`), and a check says what they would tell.
 *
 * @returns its bridge
 */
export const createDemoBrowser = (): BrowserBridge => {
	const pages = new Map<string, BrowserState>();
	const calls: unknown[][] = [];
	const heard = {
		ask: undefined as ((ask: BrowserAsk) => void) | undefined,
		focus: undefined as Parameters<BrowserBridge['onFocus']>[0] | undefined,
		key: undefined as Parameters<BrowserBridge['onKey']>[0] | undefined,
		open: undefined as Parameters<BrowserBridge['onOpen']>[0] | undefined,
		state: undefined as ((state: BrowserState) => void) | undefined,
	};
	const tell = (id: string, change: Partial<BrowserState>) => {
		const state: BrowserState = {
			canGoBack: false,
			canGoForward: false,
			error: null,
			icon: '',
			id,
			isLoading: false,
			title: '',
			url: '',
			zoom: 1,
			...pages.get(id),
			...change,
		};

		pages.set(id, state);
		heard.state?.(state);
	};
	const goTo = (id: string, url: string, canGoBack: boolean) => {
		tell(id, { canGoBack, isLoading: true, url });
		setTimeout(
			() =>
				tell(id, {
					isLoading: false,
					title: `Page of ${new URL(url).host}`,
				}),
			30,
		);
	};
	const done = (...call: unknown[]) => {
		calls.push(call);

		return Promise.resolve();
	};
	const listen = <Name extends keyof typeof heard>(
		name: Name,
		handler: (typeof heard)[Name],
	) => {
		heard[name] = handler;

		return Promise.resolve(() => {
			heard[name] = undefined as (typeof heard)[Name];
		});
	};

	(globalThis as { __vektoraPages?: object }).__vektoraPages = {
		calls,
		heard,
		pages,
		tell,
	};

	return {
		answer: (...asked) => done('answer', ...asked),
		available: () => Promise.resolve(true),
		clear: () => done('clear'),
		do: (...asked) => done('do', ...asked),
		keys: (keys) => done('keys', keys),
		onAsk: (handler) => listen('ask', handler),
		onFocus: (handler) => listen('focus', handler),
		onKey: (handler) => listen('key', handler),
		onOpen: (handler) => listen('open', handler),
		onState: (handler) => listen('state', handler),
		place: (...asked) => done('place', ...asked),
		close: (id) => {
			pages.delete(id);

			return done('close', id);
		},
		go: (id, url) => {
			goTo(id, url, true);

			return done('go', id, url);
		},
		open: (id, url) => {
			const known = pages.get(id);

			if (known) heard.state?.(known);
			else goTo(id, url, false);

			return done('open', id, url);
		},
		// a point: a picture as small as one can be
		shot: () =>
			Promise.resolve(
				'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
			),
		zoom: (id, zoom) => {
			tell(id, { zoom });

			return done('zoom', id, zoom);
		},
	};
};
