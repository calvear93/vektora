import {
	ACTIONS,
	EDITOR_ACTIONS,
	type Keybindings,
	keysOf,
} from '../shortcuts/keybindings.ts';

/** Where the links open: in the browser of the person, here, or here the ones of this computer. */
export const LINK_PLACES = ['outside', 'inside', 'local'] as const;

export type LinkPlace = (typeof LINK_PLACES)[number];

/**
 * The place the settings say the links open in.
 *
 * @param value - what the settings have
 *
 * @returns the place; the browser of the person for one that is not known
 */
export const linkPlaceOf = (value: string | undefined): LinkPlace =>
	LINK_PLACES.find((place) => place === value) ?? 'outside';

/** A web address, or nothing. */
const webOf = (url: string) => {
	const parsed = URL.canParse(url) ? new URL(url) : undefined;

	return parsed && /^https?:$/u.test(parsed.protocol) && parsed.hostname
		? parsed
		: undefined;
};

/**
 * Whether an address is of a program of this computer.
 *
 * @param url - the address
 *
 * @returns whether it is
 */
export const isLocalUrl = (url: string) => {
	const host = webOf(url)?.hostname;

	return (
		host !== undefined &&
		(host === 'localhost' ||
			host.endsWith('.localhost') ||
			host === '[::1]' ||
			host === '0.0.0.0' ||
			/^127\.\d+\.\d+\.\d+$/u.test(host))
	);
};

/**
 * Where a link is opened.
 *
 * @param url - the link
 * @param options - what the settings say, whether pages can be seen here, and whether the
 * other place is asked for
 *
 * @returns whether it is seen here
 */
export const opensHere = (
	url: string,
	{
		isAvailable,
		isOther = false,
		place,
	}: { isAvailable: boolean; place: LinkPlace; isOther?: boolean },
) => {
	// a mail, or what is not an address, is of no page
	if (!isAvailable || !webOf(url)) return false;

	const isHere = place === 'inside' || (place === 'local' && isLocalUrl(url));

	return isHere !== isOther;
};

/**
 * The address a person writes, whole: `localhost:3000`, `example.com/a`.
 *
 * @param written - what was written
 *
 * @returns the address; nothing for what is not one
 */
export const addressOf = (written: string) => {
	const text = written.trim();

	if (!text || /\s/u.test(text)) return undefined;
	if (/^[a-z][\d+\-.a-z]*:\/\//iu.test(text)) return webOf(text)?.href;

	const host = /^(?:\[[\d:a-f]+\]|[^#/:?]+)/iu.exec(text)?.[0] ?? '';
	const isLocal = isLocalUrl(`http://${text}`);
	const isAddress = /^\d+(?:\.\d+){3}$/u.test(host);

	if (!isLocal && !isAddress && !/[^.]\.[\d\-a-z]{2,}$/iu.test(host))
		return undefined;

	// a program of this computer, or of the network, seldom has a certificate
	return webOf(`${isLocal || isAddress ? 'http' : 'https'}://${text}`)?.href;
};

/**
 * How an address is called where there is no title.
 *
 * @param url - the address
 *
 * @returns its site
 */
export const siteOf = (url: string) => webOf(url)?.host ?? url;

/** A key as the system tells it, and as the app hears it. */
export interface AppKey {
	alt: boolean;
	code: number;
	ctrl: boolean;
	/** As a page is told of it. */
	key: string;
	shift: boolean;
}

/** The keys that are not a letter or a figure, by the number the system gives them. */
const CODES: Readonly<Record<string, number>> = {
	"'": 222,
	',': 188,
	'-': 189,
	'.': 190,
	'/': 191,
	';': 186,
	'=': 187,
	'[': 219,
	'\\': 220,
	']': 221,
	'`': 192,
	arrowdown: 40,
	arrowleft: 37,
	arrowright: 39,
	arrowup: 38,
	backspace: 8,
	delete: 46,
	end: 35,
	enter: 13,
	escape: 27,
	home: 36,
	insert: 45,
	pagedown: 34,
	pageup: 33,
	' ': 32,
	tab: 9,
};

const codeOf = (key: string) => {
	if (/^[\da-z]$/u.test(key)) return key.toUpperCase().codePointAt(0);

	const number = /^f(?<number>\d{1,2})$/u.exec(key)?.groups?.number;

	return number ? 0x6f + Number(number) : CODES[key];
};

/** What a page has its own use for, or has nothing to do with. */
const OF_THE_PAGE: ReadonlySet<string> = new Set([
	...EDITOR_ACTIONS,
	'compose',
	'copy',
	'fieldSelectAll',
	'fieldUndo',
	'formatDocument',
	'paste',
	'scrollToEnd',
	'tellAgent',
	'zoomIn',
	'zoomOut',
	'zoomReset',
]);

/** Loads the page again, as in every browser: over a page it is not of the app. */
const RELOAD_KEY = 'mod+r';

/** Goes to the address, as in every browser. */
export const ADDRESS_KEY = 'mod+l';

/**
 * The shortcuts that are of the app while a page has the keyboard.
 *
 * @param bindings - the shortcuts of the settings
 *
 * @returns their keys
 */
export const keysOverPages = (bindings: Keybindings): AppKey[] => {
	const all = ACTIONS.filter((action) => !OF_THE_PAGE.has(action)).flatMap(
		(action) =>
			keysOf(bindings, action).filter((keys) => keys !== RELOAD_KEY),
	);

	return [...new Set([...all, ADDRESS_KEY])].flatMap((keys) => {
		const parts = keys.toLowerCase().split('+');
		const key = parts.at(-1)!;
		const code = codeOf(key);
		const [alt, ctrl, shift] = ['alt', 'mod', 'shift'].map((name) =>
			parts.includes(name),
		) as [boolean, boolean, boolean];

		// a key alone is of who writes in the page
		return code === undefined || !(alt || ctrl || /^f\d/u.test(key))
			? []
			: [{ alt, code, ctrl: ctrl || parts.includes('ctrl'), key, shift }];
	});
};
