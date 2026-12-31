// @ts-check
/**
 * A server of pages for the checks in a browser: it serves a small site the way the core
 * does (`src-tauri/src/page.rs`), with the same bridge and the same policy, so that what
 * the interface does with a page is seen with pages that are really served.
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const BRIDGE = readFileSync(
	new URL('../src-tauri/src/page.bridge.js', import.meta.url),
	'utf8',
);
const TYPES = {
	css: 'text/css',
	html: 'text/html; charset=utf-8',
	js: 'text/javascript',
	md: 'text/plain',
	svg: 'image/svg+xml',
};

const policy = (isOnline) => {
	const web = isOnline ? ' https:' : '';

	return [
		"default-src 'none'",
		`script-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:${web}`,
		`style-src 'self' 'unsafe-inline' data: blob:${web}`,
		`img-src 'self' data: blob:${web}`,
		`font-src 'self' data: blob:${web}`,
		`connect-src data: blob:${web}`,
		`frame-src 'self' data: blob:${web}`,
		"object-src 'none'",
		"base-uri 'self'",
		"form-action 'none'",
		'sandbox allow-scripts allow-forms allow-downloads',
	].join('; ');
};

/** What tells the version of a file. */
const stampOf = (text) =>
	text === undefined ? null : `${text.length}-${text.slice(-40)}`;

/**
 * Starts serving a site, by the path of each file.
 *
 * @param {Record<string, string>} site - the files; it can be changed while it is served
 *
 * @returns {Promise<{ asked: string[], askedBy: string[], close: () => void, url: string }>} the server
 */
export const servePages = async (site) => {
	/** @type {Map<string, { draft?: [string, string], online?: Map<string, string>, store?: object }>} */
	const pages = new Map();
	const asked = [];
	/** The same, with the page that asked: checks that run at once tell theirs apart. */
	const askedBy = [];
	const of = (key) => {
		if (!pages.has(key)) pages.set(key, {});

		return pages.get(key);
	};
	const server = createServer(async (request, response) => {
		const { pathname } = new URL(request.url, 'http://x');

		response.setHeader('Cache-Control', 'no-store');

		if (request.method === 'OPTIONS' || pathname.startsWith('/~/')) {
			response.setHeader('Access-Control-Allow-Origin', '*');
			response.setHeader('Access-Control-Allow-Headers', '*');
			let body = '';

			for await (const part of request) body += part;

			const what = pathname.slice(3);
			const given = body ? JSON.parse(body) : {};
			const page = of(given.key);

			if (what === 'store') page.store = given.store;
			if (what === 'draft')
				page.draft =
					given.text === null ? undefined : [given.path, given.text];

			const text = site[given.path];
			const stamp = stampOf(text);

			if (what === 'online') {
				page.online ??= new Map();
				if (given.isOnline) page.online.set(given.path, stamp);
				else page.online.delete(given.path);

				return response.end(
					JSON.stringify(given.isOnline ? stamp : null),
				);
			}

			return response.end(
				JSON.stringify(what === 'stamp' ? stamp : null),
			);
		}

		const [, key, ...rest] = pathname.split('/');
		const path = decodeURIComponent(rest.join('/'));
		const page = of(key);
		const text = page.draft?.[0] === path ? page.draft[1] : site[path];
		const type = TYPES[path.split('.').at(-1)] ?? 'text/plain';
		const start = `<script>${BRIDGE.replace(
			'__VEKTORA_STORE__',
			JSON.stringify(page.store ?? {}).replaceAll(
				'<',
				String.raw`\u003c`,
			),
		)}</script>`;

		asked.push(path);
		askedBy.push(`${key}/${path}`);
		response.setHeader(
			'Content-Security-Policy',
			policy(
				text !== undefined &&
					page.online?.get(path) === stampOf(site[path]),
			),
		);

		if (text === undefined) {
			response.statusCode = 404;
			response.setHeader('Content-Type', TYPES.html);

			return response.end(
				`<!doctype html>${start}<script>parent.postMessage({vektoraPage:1,type:'missing'},'*')</script>`,
			);
		}

		response.setHeader('Content-Type', type);
		response.end(
			type === TYPES.html
				? text.replace(/^(?:<!doctype html>)?/iu, (own) => own + start)
				: text,
		);
	});

	await new Promise((done) => {
		server.listen(0, '127.0.0.1', () => done(undefined));
	});

	const { port } = /** @type {import('node:net').AddressInfo} */ (
		server.address()
	);

	return {
		asked,
		askedBy,
		close: () => server.close(),
		url: `http://127.0.0.1:${port}`,
	};
};
