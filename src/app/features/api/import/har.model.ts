import { writeForm } from '../../viewers/http/http-body.model.ts';
import { type Collected, collected, draftOf, sends } from './draft.model.ts';
import {
	before,
	isObject,
	listOf,
	objectOf,
	type Plain,
	textOf,
} from './plain.model.ts';

/**
 * Whether what was read is a record of what a browser asked.
 *
 * @param value - what was read
 *
 * @returns whether it is
 */
export const isHar = (value: unknown) =>
	isObject(value) && Array.isArray(objectOf(value.log).entries);

/** Headers a client writes by itself, or that say what the browser is. */
const AUTOMATIC =
	/^(?::.*|accept-encoding|connection|content-length|dnt|host|if-(?:modified-since|none-match)|priority|sec-.*|te|transfer-encoding|upgrade-insecure-requests)$/iu;

const ASSETS = new Set([
	'font',
	'image',
	'manifest',
	'media',
	'ping',
	'preflight',
	'script',
	'stylesheet',
	'texttrack',
]);
const ASSET_FILE =
	/\.(?:avif|css|gif|ico|jpe?g|m?js|map|mp[34]|png|svg|ttf|webp|woff2?)$/iu;

const isAsset = (entry: Plain, url: URL, method: string) => {
	const kind = textOf(entry._resourceType).toLowerCase();

	return (
		ASSETS.has(kind) ||
		(kind === '' && method === 'GET' && ASSET_FILE.test(url.pathname))
	);
};

const readBody = (request: Plain): { isLost: boolean; text: string | null } => {
	const data = objectOf(request.postData);
	const type = textOf(data.mimeType).toLowerCase();
	const text = textOf(data.text);
	const params = listOf(data.params);

	// the bytes of a file are not in a record, or are no text
	if (textOf(data.encoding) !== '' || text.includes('\uFFFD'))
		return { isLost: true, text: null };
	if (text !== '') return { isLost: false, text };
	if (params.length > 0 && !type.startsWith('multipart/'))
		return {
			isLost: false,
			text: writeForm(
				params.map(({ name, value }) => ({
					name: textOf(name),
					value: textOf(value),
				})),
			),
		};

	return { isLost: params.length > 0, text: null };
};

/** An address of the web; nothing for a socket, or for what the page made by itself. */
const siteOf = (address: string) => {
	const url = URL.canParse(address) ? new URL(address) : null;

	return url && /^https?:$/u.test(url.protocol) ? url : null;
};

/** The headers of a request that are of who wrote it. */
const readHeaders = (request: Plain, read: Collected) => {
	const headers = listOf(request.headers).map(({ name, value }) => ({
		isOff: false,
		name: textOf(name),
		value: textOf(value),
	}));
	const kept = headers.filter(({ name }) => !AUTOMATIC.test(name));

	if (kept.length < headers.length)
		read.skipped.add('automaticHeader', '', headers.length - kept.length);

	// it may be said only with the body
	const type = textOf(objectOf(request.postData).mimeType);

	if (type !== '' && !sends(kept, 'content-type'))
		kept.push({ isOff: false, name: 'Content-Type', value: type });

	return kept;
};

/**
 * Reads a record of what a browser asked (HAR): each request once, without the files of
 * the page, by the site it was sent to.
 *
 * @param value - what was read of its file
 *
 * @returns what it has
 */
export const readHar = (value: unknown): Collected => {
	const log = objectOf(objectOf(value).log);
	const [page] = listOf(log.pages);
	const title = textOf(page?.title);
	const read = collected(
		title === '' || title.includes('://') ? 'har' : title,
	);
	const seen = new Set<string>();

	for (const entry of listOf(log.entries)) {
		const request = objectOf(entry.request);
		const address = textOf(request.url);
		const method = textOf(request.method).toUpperCase() || 'GET';

		const url = siteOf(address);

		if (!url) {
			read.skipped.add('protocol', address.slice(0, 40));

			continue;
		}

		const what = `${method} ${url.host}${url.pathname}`;

		if (isAsset(entry, url, method)) {
			read.skipped.add('asset', url.host);

			continue;
		}

		const { isLost, text } = readBody(request);
		const key = `${method} ${address}\n${text ?? ''}`;

		if (seen.has(key)) {
			read.skipped.add('repeated', what);

			continue;
		}
		seen.add(key);

		if (isLost) read.skipped.add('body', what);

		read.drafts.push(
			draftOf({
				body: text,
				folders: [url.host],
				headers: readHeaders(request, read),
				method,
				title: `${method} ${url.pathname}`,
				url: before(address, '#'),
			}),
		);
	}

	// one site needs no folder
	if (new Set(read.drafts.map(({ folders }) => folders[0])).size === 1)
		for (const draft of read.drafts) draft.folders = [];

	return read;
};
