import { readJson } from '../../api/client/json-tree.model.ts';
import { type HttpResponse } from '../../../ipc/ipc.model.ts';

/** A header of a request. One that is off is written as a comment (`# Name: value`). */
export interface HttpHeader {
	isOff: boolean;
	/** The line it is on, from zero. */
	line: number;
	name: string;
	value: string;
}

/** A value a request keeps of its answer (`# @save NAME = $.path [secret host…]`). */
export interface HttpSave {
	hosts: string[];
	isSecret: boolean;
	name: string;
	path: string;
}

/** What a line of a request that is on, or off, says of its address (`# ?name=value`). */
export interface OffParam {
	line: number;
	text: string;
}

/** What the comments of a request say of it: `# @word rest`. */
export type DirectiveWord =
	| 'auth'
	| 'depends'
	| 'follow'
	| 'name'
	| 'no-cookie-jar'
	| 'proto-path'
	| 'proto'
	| 'save'
	| 'timeout'
	| 'without';

/**
 * Who a request says it is (`# @auth kind …`), as it is written: with the names of
 * variables and secrets in it. One that is `unknown` is not sent.
 */
export type HttpAuth =
	| {
			accessKey: string;
			kind: 'aws';
			region: string;
			secretKey: string;
			service: string;
			/** The token of a temporary session; empty for none. */
			session: string;
	  }
	| { kind: 'basic' | 'digest'; password: string; user: string }
	| { kind: 'bearer'; token: string }
	| { kind: 'none' }
	/** A token of OAuth 2, by the name it has in the settings. */
	| { kind: 'oauth2'; name: string }
	| { kind: 'unknown'; text: string };

/**
 * What the requests of a file have in common, said in comments before the first one:
 * `# @common-header Name: value` and `# @common-auth kind …`.
 */
export interface HttpCommon {
	auth: HttpAuth | null;
	headers: Array<{ line: number; name: string; value: string }>;
	/** Every line of it, from zero. */
	lines: number[];
}

/** A message written in the body of a live request, between lines `===`. */
export interface LiveMessageText {
	/** Whether it is no message: nothing more is sent (`=== end`). */
	ends: boolean;
	text: string;
	/** Whether it waits for the other side to speak (`=== wait-for-server`). */
	waits: boolean;
}

/** Where each part of a request is in its file, by lines from zero. */
export interface HttpPlace {
	after: Array<[from: number, to: number]>;
	before: Array<[from: number, to: number]>;
	body: number[];
	directives: Array<{ line: number; word: DirectiveWord }>;
	/** The empty line that ends its headers; the one after the last when there is none. */
	gap: number;
	hasGap: boolean;
	/** The first line that is about it: a comment, a script or its method. */
	start: number;
	/** The line of its `###`; -1 for the first one of a file without it. */
	title: number;
	/** The line after its last one. */
	to: number;
}

/** A request of a `.http` file. */
export interface HttpEntry {
	/** What others name it by (`# @name`); empty for one with no name. */
	id: string;
	/** The scripts that run after its answer, and before it is sent. */
	after: string;
	before: string;
	body: string | null;
	/** The requests that run before it, by their names. */
	depends: string[];
	follow: boolean;
	headers: HttpHeader[];
	/** The line its method is on, from one. */
	line: number;
	/** What a live request sends once it is open; none for any other. */
	messages: LiveMessageText[];
	/** What it is asked with: a method, or what is spoken (`LIVE_METHODS`). */
	method: string;
	/** Its title, its name, or its method and address. */
	name: string;
	offParams: OffParam[];
	place: HttpPlace;
	/** gRPC: the folders where the `.proto` files look for others. */
	protoPaths: string[];
	/** Its answers kept in files beside it, by their paths as written (`<> file`). */
	examples?: Array<{ line: number; path: string }>;
	/** gRPC: the `.proto` files; with none, the server is asked. */
	protos: string[];
	saves: HttpSave[];
	timeoutMs: number | null;
	/** What follows `###` above it. */
	title: string;
	url: string;
	/** Who it says it is, when it says so itself. */
	auth?: HttpAuth;
	/** Whether it goes with no cookies and keeps none (`# @no-cookie-jar`). */
	noCookies?: boolean;
	/** The headers of its file it does not take (`# @without Name, Other`). */
	without?: string[];
}

export interface HttpFile {
	requests: HttpEntry[];
	/** What its requests have in common; nothing when it says nothing of the kind. */
	common?: HttpCommon;
	/** What `@name = value` lines give, for every request of the file. */
	variables: Record<string, string>;
}

export const METHODS = [
	'GET',
	'POST',
	'PUT',
	'PATCH',
	'DELETE',
	'HEAD',
	'OPTIONS',
] as const;

/** What is written in the place of the method for a connection that stays open. */
export const LIVE_METHODS = [
	'GRPC',
	'WEBSOCKET',
	'SSE',
	'SOCKETIO',
	'MQTT',
] as const;

export type LiveMethod = (typeof LIVE_METHODS)[number];

/**
 * Whether a request is a connection that stays open, and not one with an answer.
 *
 * @param method - its method, as the reader gives it
 *
 * @returns whether it is opened and closed (`ipc().live`)
 */
export const isLiveMethod = (method: string): method is LiveMethod =>
	(LIVE_METHODS as readonly string[]).includes(method);

const isMethod = (word: string) =>
	(METHODS as readonly string[]).includes(word.toUpperCase()) ||
	isLiveMethod(word.toUpperCase());

const isComment = (line: string) =>
	line.startsWith('#') || line.startsWith('//');

const WORDS: Readonly<Partial<Record<string, DirectiveWord>>> = {
	auth: 'auth',
	depends: 'depends',
	follow: 'follow',
	name: 'name',
	'no-cookie-jar': 'no-cookie-jar',
	proto: 'proto',
	'proto-path': 'proto-path',
	ref: 'depends',
	save: 'save',
	timeout: 'timeout',
	without: 'without',
};

const emptyEntry = (title: string, titleLine: number): HttpEntry => ({
	id: '',
	after: '',
	before: '',
	body: null,
	depends: [],
	follow: false,
	headers: [],
	line: 0,
	messages: [],
	method: 'GET',
	name: '',
	offParams: [],
	protoPaths: [],
	protos: [],
	saves: [],
	timeoutMs: null,
	title,
	url: '',
	place: {
		after: [],
		before: [],
		body: [],
		directives: [],
		gap: -1,
		hasGap: false,
		start: -1,
		title: titleLine,
		to: 0,
	},
});

const readSave = (text: string): HttpSave => {
	const cut = text.indexOf('=');
	const said = text.slice(cut + 1).trim();
	// the name of a key between quotes may have blanks: they are of the path
	const path = /^(?:"[^"]*"|'[^']*'|[^\s"'])*/u.exec(said)?.[0] ?? '';
	const rest = said.slice(path.length).trim().split(/\s+/u);
	const isSecret = rest[0] === 'secret';

	return {
		hosts: isSecret ? rest.slice(1) : [],
		isSecret,
		name: text.slice(0, Math.max(cut, 0)).trim(),
		path,
	};
};

/** The words of a text. What is between braces is one, with the blanks it has. */
const wordsOf = (text: string) => {
	const words: string[] = [];
	// looked for once: a text of only `{` would be looked at to its end for each
	const last = text.lastIndexOf('}}');
	let word = '';

	for (let at = 0; at < text.length;) {
		const end =
			at < last && text.startsWith('{{', at)
				? text.indexOf('}}', at)
				: -1;
		const piece = end === -1 ? text.charAt(at) : text.slice(at, end + 2);

		if (end === -1 && /\s/u.test(piece)) {
			if (word !== '') words.push(word);
			word = '';
		} else word += piece;
		at += piece.length;
	}

	return word === '' ? words : [...words, word];
};

/** A text as its first word and what follows it. */
const firstWord = (text: string) => {
	const end = text.search(/\s/u);

	return end === -1
		? { rest: '', word: text }
		: { rest: text.slice(end).trim(), word: text.slice(0, end) };
};

/**
 * Reads what follows `# @auth`, or `# @common-auth`.
 *
 * @param written - what follows
 *
 * @returns who it says it is; `unknown` when it is not understood
 */
export const readAuth = (written: string): HttpAuth => {
	const text = written.trim();
	const unknown: HttpAuth = { kind: 'unknown', text };
	const { rest, word } = firstWord(text);
	const kind = word.toLowerCase();

	if (kind === 'none') return rest === '' ? { kind } : unknown;
	if (rest === '') return unknown;
	if (kind === 'bearer') return { kind, token: rest };
	if (kind === 'oauth2') return { kind, name: rest };
	if (kind === 'basic' || kind === 'digest') {
		const [user = ''] = wordsOf(rest);

		// a password is what is left of the line: it may have blanks
		return { kind, password: rest.slice(user.length).trim(), user };
	}
	if (kind !== 'aws') return unknown;

	const [accessKey, secretKey, ...others] = wordsOf(rest);
	const said = { region: '', service: '', session: '' };

	for (const one of others) {
		const { name, value = '' } =
			/^(?<name>region|service|session)=(?<value>.*)$/su.exec(one)
				?.groups ?? {};

		if (!name) return unknown;

		said[name as keyof typeof said] = value;
	}

	return accessKey && secretKey && said.region && said.service
		? { accessKey, kind, secretKey, ...said }
		: unknown;
};

/**
 * Reads a comment that says something of all the requests of a file.
 *
 * @param file - the file it is of
 * @param line - the comment
 * @param index - the line it is on, from zero
 *
 * @returns whether it is one
 */
const readCommon = (file: HttpFile, line: string, index: number) => {
	const said = line.replace(/^(?:#|\/\/)/u, '').trim();
	const { rest, word } = firstWord(said);

	if (word !== '@common-auth' && word !== '@common-header') return false;

	const common = (file.common ??= { auth: null, headers: [], lines: [] });

	common.lines.push(index);

	if (word === '@common-auth') {
		common.auth = readAuth(rest);

		return true;
	}

	const cut = rest.indexOf(':');
	const name = rest.slice(0, Math.max(cut, 0)).trim();

	if (name !== '')
		common.headers.push({
			line: index,
			name,
			value: rest.slice(cut + 1).trim(),
		});

	return true;
};

/** Reads a comment of a request into it. */
const readComment = (entry: HttpEntry, line: string, index: number) => {
	const [first = '', ...others] = line
		.replace(/^(?:#|\/\/)/u, '')
		.trim()
		.split(/\s+/u);
	const word = first.startsWith('@') ? WORDS[first.slice(1)] : undefined;
	const rest = others.join(' ');

	if (word) {
		entry.place.directives.push({ line: index, word });

		if (word === 'name') entry.id = rest;
		if (word === 'follow') entry.follow = true;
		if (word === 'auth')
			entry.auth = readAuth(
				line.slice(line.indexOf(first) + first.length),
			);
		if (word === 'no-cookie-jar') entry.noCookies = true;
		if (word === 'without')
			entry.without = [
				...(entry.without ?? []),
				...rest.split(/[\s,]+/u).filter(Boolean),
			];
		if (word === 'depends')
			entry.depends.push(...rest.split(/[\s,]+/u).filter(Boolean));
		if (word === 'save' && rest.includes('='))
			entry.saves.push(readSave(rest));
		// a path is kept as it is written, with the blanks it has
		if (word === 'proto' || word === 'proto-path') {
			const path = line.slice(line.indexOf(first) + first.length).trim();
			const held = word === 'proto' ? entry.protos : entry.protoPaths;

			if (path !== '') held.push(path);
		}
		if (word === 'timeout')
			entry.timeoutMs = /^\d+$/u.test(rest) ? Number(rest) : null;

		return;
	}

	// what is off is only told from words among the headers
	if (entry.line === 0) return;

	const off = line.startsWith('#') ? line.slice(1).trim() : '';
	const colon = off.indexOf(':');

	if (off.startsWith('?'))
		entry.offParams.push({ line: index, text: off.slice(1) });
	else if (/^[\w\-.]+$/u.test(off.slice(0, Math.max(colon, 0))))
		entry.headers.push({
			isOff: true,
			line: index,
			name: off.slice(0, colon),
			value: off.slice(colon + 1).trim(),
		});
};

/**
 * The lines of a text, without what ends them.
 *
 * @param text - the text
 *
 * @returns its lines
 */
export const linesOf = (text: string) =>
	text.replaceAll('\r\n', '\n').split('\n');

/**
 * The messages of the body of a live request, between lines `===`. After one of these
 * lines, `wait-for-server` holds the message that follows until the other side says
 * something, and `end` says that nothing more is sent.
 *
 * @param body - the body
 *
 * @returns its messages, in order
 */
export const messagesOf = (body: string): LiveMessageText[] => {
	const messages: LiveMessageText[] = [];
	let lines: string[] = [];
	let waits = false;
	const close = () => {
		const text = lines.join('\n').trim();

		if (text !== '') messages.push({ ends: false, text, waits });
		lines = [];
		waits = false;
	};

	for (const line of linesOf(body)) {
		const word = /^===(?:\s+(?<word>end|wait-for-server))?\s*$/u.exec(line);

		if (!word) {
			lines.push(line);

			continue;
		}

		close();
		waits = word.groups?.word === 'wait-for-server';
		if (word.groups?.word === 'end')
			messages.push({ ends: true, text: '', waits: false });
	}

	close();

	return messages;
};

/** Reads the line of the method into a request. */
const readFirstLine = (entry: HttpEntry, line: string, index: number) => {
	const words = line.split(/\s+/u);

	entry.method = isMethod(words[0] ?? '')
		? (words.shift() ?? '').toUpperCase()
		: 'GET';
	// `HTTP/1.1` after the address says nothing the broker needs
	entry.url = words
		.filter((word) => !/^http\/[\d.]*$/iu.test(word))
		.join(' ');
	entry.line = index + 1;
};

const SCRIPT_START = /^(?<mark>[<>])\s*\{%(?<rest>.*)$/u;

interface OpenScript {
	from: number;
	isAfter: boolean;
	lines: string[];
}

/** Reads the lines between two `###` into the file. */
const readBlock = (
	file: HttpFile,
	lines: readonly string[],
	from: number,
	to: number,
	title: string,
) => {
	const entry = emptyEntry(title, from - 1);
	const { place } = entry;
	const written: Array<{ index: number; text: string }> = [];
	let script: OpenScript | null = null;

	const closeScript = (open: OpenScript, end: number) => {
		const text = open.lines.join('\n').trim();
		const side = open.isAfter ? 'after' : 'before';

		entry[side] = entry[side] === '' ? text : `${entry[side]}\n${text}`;
		place[side].push([open.from, end]);
	};
	const start = (index: number) => {
		if (place.start === -1) place.start = index;
	};

	for (let index = from; index < to; index += 1) {
		const raw = lines[index] ?? '';
		const line = raw.trim();

		if (script) {
			const isEnd = raw.trimEnd().endsWith('%}');

			script.lines.push(isEnd ? raw.trimEnd().slice(0, -2) : raw);

			if (isEnd) {
				closeScript(script, index + 1);
				script = null;
			}

			continue;
		}

		const opening = SCRIPT_START.exec(line)?.groups;

		if (opening) {
			const rest = opening.rest ?? '';
			const isOneLine = rest.endsWith('%}');
			const open: OpenScript = {
				from: index,
				isAfter: opening.mark === '>',
				lines: [isOneLine ? rest.slice(0, -2) : rest],
			};

			start(index);

			if (isOneLine) closeScript(open, index + 1);
			else script = open;

			// what is after the script of an answer is no header
			if (entry.line > 0 && !place.hasGap && place.gap === -1)
				place.gap = index;

			continue;
		}

		if (place.hasGap) {
			written.push({ index, text: raw });
		} else if (line === '') {
			if (entry.line > 0) {
				place.gap = index;
				place.hasGap = true;
			}
		} else if (
			// only before the first request: later it is a comment as any other
			entry.line === 0 &&
			file.requests.length === 0 &&
			readCommon(file, line, index)
		) {
			continue;
		} else if (isComment(line)) {
			start(index);
			readComment(entry, line, index);
		} else if (entry.line === 0) {
			const variable = /^@(?<name>[^=]+)=(?<value>.*)$/u.exec(
				line,
			)?.groups;
			const name = variable?.name?.trim() ?? '';

			if (/^[\p{L}\p{N}\-._]+$/u.test(name))
				file.variables[name] = variable?.value?.trim() ?? '';
			else {
				start(index);
				readFirstLine(entry, line, index);
			}
		} else {
			const colon = line.indexOf(':');

			if (colon !== -1)
				entry.headers.push({
					isOff: false,
					line: index,
					name: line.slice(0, colon).trim(),
					value: line.slice(colon + 1).trim(),
				});
		}
	}

	if (entry.line === 0) return;

	place.to = to;
	if (place.gap === -1) place.gap = to;

	const said = written.findIndex(({ text }) => text.trim() !== '');
	const last = written.findLastIndex(({ text }) => text.trim() !== '');

	if (said !== -1) {
		const body = written.slice(said, last + 1);

		// the answers kept as examples are said last, and are not sent
		while (body.length > 0) {
			const { index, text } = body.at(-1) ?? { index: 0, text: '' };
			const path = /^<>\s+(?<path>\S.*)$/u.exec(text.trim())?.groups
				?.path;

			if (path !== undefined)
				entry.examples = [
					{ line: index, path },
					...(entry.examples ?? []),
				];
			else if (text.trim() !== '') break;

			body.pop();
		}

		place.body = body.map(({ index }) => index);
		if (body.length > 0)
			entry.body = body
				.map(({ text }) => text)
				.join('\n')
				.trim();
	}

	if (isLiveMethod(entry.method))
		entry.messages = messagesOf(entry.body ?? '');

	entry.name = title || entry.id || `${entry.method} ${entry.url}`;
	file.requests.push(entry);
};

/**
 * One line out of what may have come with several.
 *
 * @param text - the text
 *
 * @returns it, with a blank where each line ended
 */
export const oneLine = (text: string) => {
	const lines = text.split(/[\n\r]+/u);

	return lines.length === 1
		? text
		: lines.map((line) => line.trim()).join(' ');
};

/**
 * Reads a `.http` file: requests with `###` between them, each a line with its method
 * and address, its headers, an empty line and its body. `@name = value` gives a
 * variable; `#` and `//` start a comment, and some of them say something of the
 * request (`# @depends login`). The core reads the same (`http_file.rs`): both are held
 * to the cases of `fixtures/http`.
 *
 * @param text - the text of the file
 *
 * @returns its requests and its variables
 */
export const parseHttpFile = (text: string): HttpFile => {
	const file: HttpFile = { requests: [], variables: {} };
	const lines = linesOf(text);
	let title = '';
	let from = 0;

	for (const [index, raw] of lines.entries()) {
		const line = raw.trim();

		if (!line.startsWith('###')) continue;

		readBlock(file, lines, from, index, title);
		title = line.slice(3).trim();
		from = index + 1;
	}

	readBlock(file, lines, from, lines.length, title);

	return file;
};

/** A header a request goes with. */
export interface WholeHeader {
	/** Whether it is of its file, and not its own. */
	isCommon: boolean;
	name: string;
	value: string;
}

const isSameHeader = (one: string, other: string) =>
	one.toLowerCase() === other.toLowerCase();

/**
 * The headers a request goes with: the ones of its file it does not write otherwise nor
 * leave out, and its own that are on. The core does the same (`HttpFile::inherited`).
 *
 * @param file - the file
 * @param entry - the request
 *
 * @returns the headers, in order
 */
export const wholeHeaders = (
	{ common }: HttpFile,
	{ auth, headers, method, without = [] }: HttpEntry,
): WholeHeader[] => {
	const own = headers.filter(({ isOff }) => !isOff);

	return [
		// what MQTT writes as headers are options of its own: nothing of http is one
		...(method === 'MQTT' ? [] : (common?.headers ?? []))
			.filter(
				({ name }) =>
					!own.some((one) => isSameHeader(one.name, name)) &&
					// its own way to say who it is weighs more than any header
					!(auth && isSameHeader(name, 'authorization')) &&
					!without.some((one) => isSameHeader(one, name)),
			)
			.map(({ name, value }) => ({ isCommon: true, name, value })),
		...own.map(({ name, value }) => ({ isCommon: false, name, value })),
	];
};

/**
 * Who a request says it is: what it says itself, or what its file does when it goes with
 * no `Authorization`.
 *
 * @param file - the file
 * @param entry - the request
 *
 * @returns who it says it is and whether its file does; nothing when neither does
 */
export const wholeAuth = (
	file: HttpFile,
	entry: HttpEntry,
): { auth: HttpAuth; isCommon: boolean } | null => {
	if (entry.auth) return { auth: entry.auth, isCommon: false };

	const isWritten = wholeHeaders(file, entry).some(({ name }) =>
		isSameHeader(name, 'authorization'),
	);

	return file.common?.auth && !isWritten && entry.method !== 'MQTT'
		? { auth: file.common.auth, isCommon: true }
		: null;
};

/**
 * The value of a header of a request that is on.
 *
 * @param entry - the request
 * @param name - the name of the header, in any case
 *
 * @returns its value; nothing when it has none
 */
export const headerOf = (entry: HttpEntry, name: string) =>
	entry.headers.find(
		(header) =>
			!header.isOff && header.name.toLowerCase() === name.toLowerCase(),
	)?.value;

/**
 * The body of an answer, as it reads best: JSON set out on its lines, the rest as it is.
 *
 * @param body - the body
 * @param contentType - what the answer says it is
 *
 * @returns the text to show, and the name of a file of its kind (for its colours)
 */
export const readBody = (
	body: string,
	contentType: string,
): { name: string; text: string } => {
	const type = contentType.toLowerCase();

	if (type.includes('json') || /^\s*[[{]/u.test(body)) {
		// an identifier longer than a number holds is written as it came
		const read = readJson(body);

		// what is not JSON after all is shown as it came
		if (read)
			return {
				name: 'response.json',
				text: JSON.stringify(read.value, null, 2),
			};
	}

	if (type.includes('html')) return { name: 'response.html', text: body };
	if (type.includes('xml')) return { name: 'response.xml', text: body };

	return { name: 'response.txt', text: body };
};

/**
 * What an answer says it is.
 *
 * @param response - the answer
 *
 * @returns its type; empty when it says none
 */
export const contentTypeOf = (response: HttpResponse) =>
	response.headers.find(
		([name]) => name.toLowerCase() === 'content-type',
	)?.[1] ?? '';

/**
 * How an answer went, by its status.
 *
 * @param status - the status of the answer
 *
 * @returns the tone it is shown in
 */
export const statusTone = (status: number) =>
	status >= 500
		? 'danger'
		: status >= 400
			? 'warning'
			: status >= 300
				? 'info'
				: 'success';

/** How many files are kept read: the ones open in the client, and some more. */
const READ = 32;

const read = new Map<string, HttpFile>();

/**
 * Reads a `.http` file once for each text it has: who asks at every key, for every
 * file that is open, gets what was read the time before. What it gives is shared, and
 * is not to be changed.
 *
 * @param text - the text of the file
 *
 * @returns its requests and its variables
 */
export const readHttpFile = (text: string): Readonly<HttpFile> => {
	const known = read.get(text);

	if (known) return known;

	const file = parseHttpFile(text);

	read.set(text, file);

	for (const oldest of read.keys()) {
		if (read.size <= READ) break;

		read.delete(oldest);
	}

	return file;
};
