import bridge from '../../../src-tauri/src/page.bridge.js?raw';
import { type FilesBridge, type PagesBridge } from './ipc.model.ts';

/** The folder of the pages of the preview. */
const ROOT = '~/projects/api';

const NO_POLICY = { onlinePolicy: '', policy: '' };

/**
 * The HTML files of the browser preview. With no server behind, each one is an address
 * of its own that holds its text: its anchors and its scripts work, and there is nothing
 * beside it. The checks give a server of theirs (`?pages=`), which serves files as the
 * core does.
 *
 * @param files - the files of the preview
 * @param server - where a server of pages is
 *
 * @returns pages of the preview
 */
export const createDemoPages = (
	files: FilesBridge,
	server: string | null,
): PagesBridge => {
	let count = 0;
	const post = async (what: string, body: object) => {
		const answer = await fetch(`${server}/~/${what}`, {
			body: JSON.stringify(body),
			method: 'POST',
		});

		return (await answer.json()) as string | null;
	};
	const addressOf = async (path: string) => {
		const { text } = await files.read(path);
		const script = `<script>${bridge.replace('__VEKTORA_STORE__', '{}')}</script>`;

		return URL.createObjectURL(
			new Blob([script + text], { type: 'text/html' }),
		);
	};

	return {
		browse: () => Promise.resolve(),
		close: () => Promise.resolve(),
		open: async (path) => {
			// every window counts from one: the server of a check tells them apart by this
			const key = `page${++count}-${crypto.randomUUID().slice(0, 8)}`;

			if (server) {
				const base = `${server}/${key}/`;
				const place = path.replace(`${ROOT}/`, '');

				return {
					...NO_POLICY,
					base,
					key,
					root: ROOT,
					url: base + encodeURI(place),
				};
			}

			const url = await addressOf(path);

			return { ...NO_POLICY, base: url, key, root: ROOT, url };
		},
		setDraft: async (key, path, text) => {
			if (server) await post('draft', { key, path, text });
		},
		setOnline: (key, path, isOnline) =>
			server
				? post('online', { isOnline, key, path })
				: Promise.resolve(null),
		setStore: async (key, store) => {
			if (server) await post('store', { key, store });
		},
		stamp: (key, path) =>
			server ? post('stamp', { key, path }) : Promise.resolve('1'),
	};
};
