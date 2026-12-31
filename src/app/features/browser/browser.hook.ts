import { useAtomValue, useSetAtom, useStore } from 'jotai';
import { useEffect } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configOf } from '../../store/config.store.ts';
import { showMenu } from '../menus/menu.model.ts';
import {
	focusPaneAtom,
	updatePaneAtom,
	workspaceAtom,
} from '../workspace/workspace.store.ts';
import { keysOverPages, siteOf } from './browser.model.ts';
import {
	browserAvailableAtom,
	leavingPages,
	openPageAtom,
	pageAsksAtom,
	pageStatesAtom,
} from './browser.store.ts';
import { linkItems } from './link-menu.ts';

/** How long a page that is in no pane is waited for: its tab may be on its way to a window. */
const LEFT_FOR = 2000;

/** Told to the pane of a page: its address is to be written in. */
export const ADDRESS_EVENT = 'vektora:address';

/**
 * Keeps what the pages do in the tabs they are in, closes the ones whose pane is gone, and
 * offers what can be done with a link where one is.
 */
export const useBrowserPages = () => {
	const store = useStore();
	const { browser: texts } = useAppTexts();
	const setAvailable = useSetAtom(browserAvailableAtom);
	const isAvailable = useAtomValue(browserAvailableAtom);
	const keybindings = useAtomValue(configOf('keybindings'))?.keybindings;

	useEffect(() => {
		void ipc()
			.browser.available()
			.then(setAvailable, () => undefined);
	}, [setAvailable]);

	useEffect(() => {
		if (isAvailable && keybindings)
			void ipc()
				.browser.keys(
					keysOverPages(keybindings).map(
						({ alt, code, ctrl, shift }) => ({
							alt,
							code,
							ctrl,
							shift,
						}),
					),
				)
				.catch(() => undefined);
	}, [isAvailable, keybindings]);

	useEffect(() => {
		if (!isAvailable) return;

		const { browser } = ipc();
		const listening = [
			browser.onState((state) => {
				const { error, id, title, url } = state;

				store.set(pageStatesAtom, (now) => new Map(now).set(id, state));
				store.set(updatePaneAtom, {
					paneId: id,
					// one that is not there does not take the place of the one asked for
					change: {
						title: title || siteOf(url),
						...(!error && url !== 'about:blank' && { url }),
					},
				});
			}),
			browser.onAsk((ask) =>
				store.set(pageAsksAtom, (now) => [...now, ask]),
			),
			browser.onOpen(({ more }) => void store.set(openPageAtom, more)),
			browser.onFocus(({ id }) => {
				// the page has the keyboard: when the window has it again, it is not to
				// be given to the page once more
				if (document.activeElement instanceof HTMLElement)
					document.activeElement.blur();
				store.set(focusPaneAtom, id);
			}),
			browser.onKey(({ id, more }) => {
				const pressed = keysOverPages(
					store.get(configOf('keybindings'))?.keybindings ?? {},
				).find(
					({ alt, code, ctrl, shift }) =>
						alt === more.alt &&
						code === more.code &&
						ctrl === more.ctrl &&
						shift === more.shift,
				);

				if (!pressed) return;
				if (pressed.ctrl && pressed.key === 'l') {
					globalThis.dispatchEvent(
						new CustomEvent(ADDRESS_EVENT, { detail: id }),
					);

					return;
				}

				document.body.dispatchEvent(
					new KeyboardEvent('keydown', {
						altKey: pressed.alt,
						bubbles: true,
						cancelable: true,
						ctrlKey: pressed.ctrl,
						key: pressed.key,
						shiftKey: pressed.shift,
					}),
				);
				// one that opened nothing to write in leaves the keyboard to the page
				setTimeout(() => {
					const { activeElement, body } = document;
					const { activeTabId, tabs } = store.get(workspaceAtom);
					const active = tabs.find((tab) => tab.id === activeTabId);

					if (activeElement === body && active?.activePaneId === id)
						void ipc()
							.browser.do(id, 'focus')
							.catch(() => undefined);
				}, 200);
			}),
		];

		return () => {
			for (const one of listening)
				void one.then((stop) => stop()).catch(() => undefined);
		};
	}, [isAvailable, store]);

	useEffect(() => {
		const pagesNow = () =>
			new Set(
				store
					.get(workspaceAtom)
					.tabs.flatMap(({ panes }) => panes)
					.filter(({ kind }) => kind === 'browser')
					.map(({ id }) => id),
			);
		let before = pagesNow();

		return store.sub(workspaceAtom, () => {
			const now = pagesNow();

			for (const id of before)
				if (!now.has(id) && !leavingPages.delete(id))
					setTimeout(() => {
						if (pagesNow().has(id)) return;

						// the window that has it now keeps it: the core knows which
						void ipc()
							.browser.close(id)
							.catch(() => undefined);
						store.set(pageStatesAtom, (states) => {
							const rest = new Map(states);

							rest.delete(id);

							return rest;
						});
						store.set(pageAsksAtom, (asks) =>
							asks.filter((ask) => ask.id !== id),
						);
					}, LEFT_FOR);

			before = now;
		});
	}, [store]);

	useEffect(() => {
		const offer = (event: MouseEvent) => {
			const link =
				event.target instanceof Element &&
				event.target.closest<HTMLAnchorElement>('a[href]');
			const url = link ? (link.getAttribute('href') ?? '') : '';

			if (!/^(?:https?|mailto):/iu.test(url)) return;

			// before the pane it is in offers its own
			event.preventDefault();
			event.stopPropagation();
			showMenu(event, linkItems(url, texts), { label: texts.linkMenu });
		};

		globalThis.addEventListener('contextmenu', offer, { capture: true });

		return () =>
			globalThis.removeEventListener('contextmenu', offer, {
				capture: true,
			});
	}, [texts]);
};
