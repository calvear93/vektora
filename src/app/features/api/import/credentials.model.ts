import { secretNameFor } from '../../viewers/http/environments.model.ts';
import {
	readMultipart,
	writeMultipart,
} from '../../viewers/http/http-body.model.ts';

/*
 * What is a credential in the requests of another program, and how it is taken out: its
 * value goes to a secret, and its name to the text.
 */

/** A credential that was found: the text has only its name. */
export interface FoundSecret {
	/** Where it may be sent: the hosts of the requests that use it. */
	hosts: string[];
	name: string;
	/** What it was called where it was found. */
	note: string;
	/**
	 * Its value, for the store of the system and for nothing else: it is never to be shown
	 * nor written. Empty when what was imported says there is one and does not have it.
	 */
	value: string;
}

/** The most secrets an import makes: past them what is found is left out whole. */
const MOST = 1000;

/** How many letters of a value it is first looked for by. */
const START = 6;

/** What a word at the end of a name says: that it is about a credential, not one. */
const ABOUT = new Set([
	'algorithm',
	'at',
	'count',
	'description',
	'enabled',
	'endpoint',
	'expiration',
	'expires',
	'expiry',
	'field',
	'format',
	'header',
	'hint',
	'id',
	'in',
	'label',
	'length',
	'limit',
	'method',
	'name',
	'policy',
	'required',
	'scheme',
	'type',
	'uri',
	'url',
]);

const ALWAYS =
	/(?:apikey|clave|contrasena|credentials?|jwt|passphrase|passwd|password|passwort|pwd|secret)$/u;
const AT_END = /^(?:auth|bearer|pass|sig|signature)$|token$/u;

/** What makes a credential of a `key`. */
const OF_KEY = new Set([
	'access',
	'account',
	'api',
	'app',
	'auth',
	'consumer',
	'encryption',
	'master',
	'private',
	'session',
	'shared',
	'signing',
	'subscription',
]);

/**
 * Whether a header, a field or a variable is called as a credential is.
 *
 * @param name - its name
 *
 * @returns whether it is
 */
export const isCredentialName = (name: string) => {
	const words = name
		.slice(0, 200)
		.normalize('NFD')
		.replaceAll(/\p{M}/gu, '')
		// `accessToken` and `APIKey` are two words
		.replaceAll(/(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/gu, ' ')
		.split(/[^A-Za-z]+/u)
		.filter(Boolean)
		.map((word) => word.toLowerCase());
	const last = words.at(-1) ?? '';

	if (last === 'sid' || (last === 'id' && words.at(-2) === 'session'))
		return true;
	if (ABOUT.has(last)) return false;

	return (
		words.some((word) => ALWAYS.test(word)) ||
		AT_END.test(last) ||
		words.some(
			(word, at) => word === 'key' && OF_KEY.has(words[at - 1] ?? ''),
		)
	);
};

/**
 * Whether a header is a key: one that ends in `key`, but for the ones that say which
 * thing it is about.
 *
 * @param name - its name
 *
 * @returns whether it is
 */
export const isKeyHeader = (name: string) =>
	/(?:^|-)key$/iu.test(name) &&
	!/cache|idempotency|partition|routing|sort|surrogate|websocket/iu.test(
		name,
	);

const NAMED = /(?<name>\{\{[^{}]*\}\})/u;

/** What stands where a credential goes and is none: an example, a mask, a name. */
const isSample = (value: string) => {
	const plain = value.trim();

	return (
		plain === '' ||
		/^(?:\*+|•+|\.+|<[^<>]*>|false|null|string|true|undefined|\[?redacted\]?)$/iu.test(
			plain,
		)
	);
};

/** Tokens that are known by how they look, wherever they are. */
const TOKENS = [
	/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/gu,
	/\bgh[oprsu]_[0-9A-Za-z]{20,}/gu,
	/\bgithub_pat_\w{20,}/gu,
	/\bglpat-[\w-]{20,}/gu,
	/\bsk-[\w-]{20,}/gu,
	/\bxox[abeprs]-[\w-]{10,}/gu,
	/\bAKIA[0-9A-Z]{16}\b/gu,
	/\bAIza[\w-]{30,}/gu,
	/(?<=\b[Bb]earer\s)[\w+\-./=~]{8,}/gu,
];

const KEY_START = '-----BEGIN ';
const KEY_END = '-----END ';

/**
 * Whether a credential is a word that is said of other things as well: put out of all the
 * texts, it would take with it addresses and names of fields.
 */
const isWord = (value: string) =>
	isCredentialName(value) ||
	/^(?:admin|administrator|changeme|default|example|master|postgres|private|public|testing|welcome)$/iu.test(
		value,
	);

/** Whether a part of a text is all that is given to a name, and not a word of it. */
const isWholeValue = (text: string, from: number, to: number) =>
	/[:=]\s*\\?["'`]?$/u.test(text.slice(Math.max(0, from - 12), from)) &&
	/^(?:$|[\s"&',;<\\`}])/u.test(text.slice(to, to + 1));

const escaped = (text: string) =>
	text.replaceAll(/[$()*+./?[\\\]^{|}]/gu, String.raw`\$&`);

const percent = (text: string) => {
	try {
		return encodeURIComponent(text);
	} catch {
		return text;
	}
};

const decoded = (text: string) => {
	try {
		return atob(text);
	} catch {
		return null;
	}
};

/** Where the user of `user:password` ends: not between braces, where a `:` is of a name. */
const endOfUser = (pair: string) => {
	let at = 0;

	for (const part of pair.split(NAMED)) {
		const cut = part.startsWith('{{') ? -1 : part.indexOf(':');

		if (cut !== -1) return at + cut;

		at += part.length;
	}

	return -1;
};

/** Takes the credentials out of texts, and keeps each once. */
export class SecretKeeper {
	/** Makes a secret that has no value yet: the person is to write it. */
	ask(note: string) {
		const secret =
			this.#open.find((one) => one.note === note) ?? this.#make(note, '');

		if (!this.#open.includes(secret)) this.#open.push(secret);

		return `{{secret:${secret.name}}}`;
	}

	/** The value of `Authorization`: how it asks stays, and who does too. */
	authorization(text: string, note = 'Authorization') {
		const cut = text.trim().indexOf(' ');
		const scheme = cut === -1 ? '' : text.trim().slice(0, cut);
		const rest = text
			.trim()
			.slice(cut + 1)
			.trim();

		if (scheme === '') return this.value(text, note);
		if (scheme.toLowerCase() !== 'basic')
			return `${scheme} ${this.value(rest, scheme === 'Bearer' ? 'token' : note)}`;

		const pair =
			rest.includes(':') || rest.includes('{{') ? rest : decoded(rest);
		const at = pair === null ? -1 : endOfUser(pair);

		if (pair === null || at === -1 || /\p{Cc}/u.test(pair))
			return `${scheme} ${this.value(rest, note)}`;

		return `${scheme} ${pair.slice(0, at)}:${this.value(pair.slice(at + 1), 'password')}`;
	}

	/** A body, by what it says it is. */
	body(text: string, type: string) {
		const lower = type.toLowerCase();

		if (lower.startsWith('multipart/')) {
			const fields = readMultipart(text);
			const next = fields.map((field) =>
				!field.isFile && isCredentialName(field.name)
					? { ...field, value: this.value(field.value, field.name) }
					: field,
			);
			const isSame = next.every(
				(field, at) => field.value === fields[at]?.value,
			);
			const mark = text.split('\n', 1)[0]?.trim().slice(2);

			return isSame ? text : writeMultipart(next, mark);
		}

		if (lower.includes('x-www-form-urlencoded')) return this.pairs(text);

		return this.fields(text);
	}

	/** The credentials of a JSON, an XML or a program, by the names they are under. */
	fields(text: string) {
		return text
			.replaceAll(
				/(?<before>"(?<name>[^"\\]{1,100})"\s*:\s*")(?<value>(?:[^"\\]|\\.)*)"/gu,
				(whole: string, before: string, name: string, value: string) =>
					isCredentialName(name)
						? `${before}${this.value(value, name)}"`
						: whole,
			)
			.replaceAll(
				// JSON inside a text of JSON
				/(?<before>\\"(?<name>[^"\\]{1,100})\\"\s*:\s*\\")(?<value>[^"\\]*)\\"/gu,
				(whole: string, before: string, name: string, value: string) =>
					isCredentialName(name)
						? String.raw`${before}${this.value(value, name)}\"`
						: whole,
			)
			.replaceAll(
				/(?<before><(?:[\w\-.]{1,50}:)?(?<name>[\w\-.]{1,100})>)(?<value>[^<>]+)(?=<\/)/gu,
				(whole: string, before: string, name: string, value: string) =>
					isCredentialName(name)
						? `${before}${this.value(value, name)}`
						: whole,
			);
	}

	/** The value of a header; `isSure` for one that was said to be of who asks. */
	header(name: string, value: string, isSure = false) {
		const lower = name.trim().toLowerCase();

		if (lower === 'authorization' || lower === 'proxy-authorization')
			return this.authorization(value, name.trim());
		if (lower === 'cookie') return this.#cookie(value);

		return isSure || isCredentialName(name) || isKeyHeader(lower)
			? this.value(value, name.trim())
			: this.text(value);
	}

	/** Keeps a value, and gives what is written in its place. */
	keep(value: string, note: string) {
		let secret = this.#byValue.get(value);

		if (!secret) {
			if (this.#byValue.size >= MOST) {
				this.left += 1;

				return '';
			}

			secret = this.#make(note, value);
			this.#byValue.set(value, secret);
			this.#known = null;
		}

		return `{{secret:${secret.name}}}`;
	}

	/** Takes out of a text the values that were found anywhere, however it writes them. */
	known(text: string) {
		this.#known ??= this.#startsOf();

		const { pattern, starts } = this.#known;
		const parts: string[] = [];
		let from = 0;

		if (starts.size === 0) return text;

		pattern.lastIndex = 0;

		for (
			let match = pattern.exec(text);
			match;
			match = pattern.exec(text)
		) {
			const { index } = match;
			const found = starts.get(match[0])?.find(
				(form) =>
					text.startsWith(form, index) &&
					// one that is a word may be said for what it means
					(!isWord(form) ||
						isWholeValue(text, index, index + form.length)),
			);

			// the next one may start inside of this one
			pattern.lastIndex = index + (found?.length ?? 1);

			if (found === undefined) continue;

			parts.push(text.slice(from, index), this.#named(found));
			from = index + found.length;
		}

		return parts.length === 0 ? text : parts.join('') + text.slice(from);
	}

	/** `name=value` pairs with `&` between them, as an address or a form has them. */
	pairs(text: string, sure: readonly string[] = []) {
		return text
			.split('&')
			.map((pair) => {
				const cut = pair.indexOf('=');
				const name = pair.slice(0, Math.max(cut, 0));

				return cut !== -1 &&
					(sure.includes(name) || isCredentialName(name))
					? `${name}=${this.value(pair.slice(cut + 1), name)}`
					: pair;
			})
			.join('&');
	}

	/** A program: what it keeps under the name of a credential is one. */
	script(text: string) {
		return text.replaceAll(
			/(?<before>(?<name>[\w-]{1,100})["']?\s{0,20}[,:=]\s{0,20}(?<quote>["'`]))(?<value>[^\n"'`]{4,})(?=\k<quote>)/gu,

			(
				whole: string,
				before: string,
				name: string,
				_quote: string,
				value: string,
			) =>
				isCredentialName(name)
					? `${before}${this.value(value, name)}`
					: whole,
		);
	}

	/** Takes out what looks as a token, and a private key. */
	text(given: string) {
		let text = given;

		for (const pattern of TOKENS)
			text = text.replaceAll(pattern, (found) =>
				this.keep(found, 'token'),
			);

		let from = text.indexOf(KEY_START);

		while (from !== -1) {
			const end = text.indexOf(KEY_END, from);
			const to = end === -1 ? -1 : text.indexOf('-----', end + 9);

			if (to === -1) break;

			const key = text.slice(from, to + 5);
			const written = key.includes('PRIVATE KEY')
				? this.keep(key, 'private_key')
				: key;

			text = text.slice(0, from) + written + text.slice(to + 5);
			from = text.indexOf(KEY_START, from + written.length);
		}

		return text;
	}

	/**
	 * An address, and who asks when it says so before its host: that goes in a header,
	 * for the broker puts no secret there.
	 */
	url(
		text: string,
		sure: readonly string[] = [],
	): { authorization: string | null; url: string } {
		const cut = text.indexOf('?');
		const address = cut === -1 ? text : text.slice(0, cut);
		const query =
			cut === -1 ? '' : `?${this.pairs(text.slice(cut + 1), sure)}`;
		const who = /^(?<scheme>[a-z]+:\/\/)(?<who>[^/@]*)@/iu.exec(address);

		if (!who) return { authorization: null, url: address + query };

		const said = who.groups?.who ?? '';
		const plain = said.split(NAMED).map((part) => {
			try {
				return part.startsWith('{{') ? part : decodeURIComponent(part);
			} catch {
				return part;
			}
		});

		return {
			url: `${who.groups?.scheme ?? ''}${address.slice(who[0].length)}${query}`,
			authorization: this.authorization(
				`Basic ${plain.join('')}${said.includes(':') ? '' : ':'}`,
			),
		};
	}

	/** A value that is a credential, whatever it looks like. What is a name stays. */
	value(text: string, note: string) {
		if (isSample(text)) return text;

		const parts = text.split(NAMED);

		if (parts.length === 1) return this.keep(text, note);

		return parts
			.map((part) =>
				// what joins two names says nothing by itself
				part.startsWith('{{') || part.length < 8
					? part
					: this.keep(part, note),
			)
			.join('');
	}

	/** A `Cookie`: each may be a session, so all of it is one secret. */
	#cookie(text: string) {
		if (!text.includes('{{')) return this.value(text, 'Cookie');

		return text
			.split(';')
			.map((pair) => {
				const cut = pair.indexOf('=');

				return cut === -1 || pair.includes('{{')
					? pair
					: `${pair.slice(0, cut + 1)}${this.value(pair.slice(cut + 1), pair.slice(0, cut))}`;
			})
			.join(';');
	}

	#make(note: string, value: string): FoundSecret {
		const secret: FoundSecret = {
			hosts: [],
			name: secretNameFor(this.#prefix, note, this.#taken),
			note,
			value,
		};

		this.#taken.push(secret.name);

		return secret;
	}

	/** What is written in the place of a known value, as it was found. */
	#named(found: string) {
		if (this.#byValue.has(found)) return this.keep(found, '');

		// one that is written in another way is another value
		const same = [...this.#byValue.values()].find(
			({ value }) => percent(value) === found,
		);

		return this.keep(found, same?.note ?? 'secret');
	}

	/** What each found value starts with, and how it goes on: the longest one first. */
	#startsOf() {
		const starts = new Map<string, string[]>();
		const forms = new Set(
			[...this.#byValue.keys()].flatMap((value) => [
				value,
				percent(value),
			]),
		);

		for (const form of [...forms].toSorted((a, b) => b.length - a.length)) {
			// a shorter one may be any word
			if (form.length < START) continue;

			const start = form.slice(0, START);
			const held = starts.get(start) ?? [];

			held.push(form);
			starts.set(start, held);
		}

		const pattern = [...starts.keys()].map(escaped).join('|');

		return { pattern: new RegExp(pattern, 'gu'), starts };
	}

	constructor(prefix: string, taken: readonly string[]) {
		this.#prefix = prefix;
		this.#taken = [...taken];
	}

	/** How many were left out for being too many. */
	left = 0;

	readonly #byValue = new Map<string, FoundSecret>();

	/** What looks for all the known values at once; made anew when there is another. */
	#known: { pattern: RegExp; starts: Map<string, string[]> } | null = null;

	readonly #open: FoundSecret[] = [];

	readonly #prefix: string;

	readonly #taken: string[];

	get secrets(): FoundSecret[] {
		return [...this.#byValue.values(), ...this.#open];
	}
}
