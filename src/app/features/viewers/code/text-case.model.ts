import { type TextAction } from '../../shortcuts/text-actions.ts';

/** What makes a text of another; nothing when that text cannot be read as it says. */
type Change = (text: string) => string | undefined;

// the letters with a stroke or made of two: no accent comes off them
const LETTERS: Readonly<Record<string, string>> = {
	Æ: 'AE',
	æ: 'ae',
	Đ: 'D',
	đ: 'd',
	Ð: 'D',
	ð: 'd',
	Ħ: 'H',
	ħ: 'h',
	ı: 'i',
	Ł: 'L',
	ł: 'l',
	Ø: 'O',
	ø: 'o',
	Œ: 'OE',
	œ: 'oe',
	ẞ: 'SS',
	ß: 'ss',
	Þ: 'TH',
	þ: 'th',
	Ŧ: 'T',
	ŧ: 't',
};

const QUOTES = /["'`«´»ʹʺʻʼʽ‘’‚‛“”„‟′″‹›＂＇]/gu;

/** The marks of an accent that go alone, with no letter under them. */
const LOOSE = /[¨¯¸ˆˇ˘˙˚˛˜˝]/gu;

/**
 * What takes room and is not seen: marks of direction, spaces of no width, and controls.
 * The joiners are apart: an emoji and some scripts are written with them.
 */
const INVISIBLE =
	// eslint-disable-next-line no-control-regex, regexp/no-control-character -- the controls are what is looked for
	/[\u0000-\u0008\v\f\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu;
const LOOSE_JOINERS =
	/(?<![\p{Emoji_Modifier}\p{Extended_Pictographic}\u{fe0f}]|(?!\p{Script=Latin})[\p{L}\p{M}])[\u200c\u200d]/gu;

/** Does the same to each line: a name goes in one, and never takes the next with it. */
const byLine = (change: (line: string) => string): Change => {
	return (text) => text.split('\n').map(change).join('\n');
};

// a letter with its marks is taken whole; the ones of other scripts are letters of their
// own (й, が), and stay
const withoutAccents = (text: string, keepsEnye = false) =>
	text.replaceAll(/\p{L}[\u0300-\u036f]*/gu, (letter) => {
		const parts = letter.normalize('NFD');
		const isEnye = /^n\u0303$/iu.test(parts);

		if (!/^[\p{Script=Greek}\p{Script=Latin}]/u.test(parts)) return letter;
		if (keepsEnye && isEnye) return letter;

		return parts.replaceAll(/[\u0300-\u036f]/gu, '');
	});

const withoutQuotes = (text: string) => text.replaceAll(QUOTES, '');

const normalized = (text: string) =>
	withoutQuotes(withoutAccents(text))
		.replaceAll(LOOSE, '')
		.replaceAll(/\p{L}/gu, (letter) => LETTERS[letter] ?? letter);

const lower = (text: string) => text.toLowerCase();
const upper = (text: string) => text.toUpperCase();

const capital = (word: string) => {
	const [first = '', ...rest] = word;

	return upper(first) + lower(rest.join(''));
};

/**
 * The words of a name, however it is written: `parseHTMLText`, `parse-html-text` and
 * `Parse HTML text` have the same three. A figure stays with the letters before it.
 *
 * @param text - the name
 *
 * @returns its words, as they were written
 */
export const wordsOf = (text: string) =>
	withoutQuotes(text)
		.replaceAll(/(?<=[\p{Ll}\p{N}])(?=\p{Lu})/gu, ' ')
		.replaceAll(/(?<=\p{Lu})(?=\p{Lu}\p{Ll})/gu, ' ')
		.split(/[^\p{L}\p{M}\p{N}]+/u)
		.filter(Boolean);

/** Writes the words of each line in another way; what is around them stays. */
const named = (write: (words: string[]) => string) =>
	byLine((line) => {
		const words = wordsOf(line);

		if (words.length === 0) return line;

		const start = line.length - line.trimStart().length;
		const end = line.trimEnd().length;

		return line.slice(0, start) + write(words) + line.slice(end);
	});

const joined = (by: string, change: (word: string) => string) =>
	named((words) => words.map(change).join(by));

const toBase64: Change = (text) =>
	btoa(
		Array.from(new TextEncoder().encode(text), (byte) =>
			String.fromCodePoint(byte),
		).join(''),
	);

/** Undoes something that not every text is: with one that is not, there is nothing. */
const attempt = (change: (text: string) => string): Change => {
	return (text) => {
		try {
			return change(text);
		} catch {
			return undefined;
		}
	};
};

const fromBase64 = attempt((text) => {
	const plain = text
		.replaceAll(/\s/gu, '')
		.replaceAll('-', '+')
		.replaceAll('_', '/');
	const bytes = Uint8Array.from(atob(plain), (letter) =>
		letter.codePointAt(0)!,
	);

	// what is not a text (an image) is left as it is
	return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
		bytes,
	);
});

const HTML: Readonly<Record<string, string>> = {
	'"': '&quot;',
	'&': '&amp;',
	"'": '&#39;',
	'<': '&lt;',
	'>': '&gt;',
};

const fromHtml: Change = (text) => {
	const reader = document.createElement('textarea');

	// one entity at a time: nothing of the text is read as a tag
	return text.replaceAll(
		/&(?:#\d+|#x[\da-f]+|[a-z][\da-z]*);/giu,
		(entity) => {
			reader.innerHTML = entity;

			return reader.value;
		},
	);
};

const fromJson = attempt((text) => {
	const isQuoted = /^\s*".*"\s*$/su.test(text);
	const read: unknown = JSON.parse(isQuoted ? text : `"${text}"`);

	if (typeof read !== 'string') throw new TypeError('not a text');

	return read;
});

/** What each action does to a text; the ones of whole lines are in `LINES`. */
export const CHANGES: Readonly<
	Record<Exclude<TextAction, keyof typeof LINES>, Change>
> = {
	textUpper: upper,
	textLower: lower,
	textTitle: (text) =>
		text.replaceAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’]*/gu, capital),
	textSentence: (text) =>
		lower(text).replaceAll(
			// the first letter of the text, of a line, and after what ends a sentence
			/(?<=^|\n|[!.?…]["')»”]*\s)[^\p{L}\p{N}\n]*\p{L}/gu,
			upper,
		),
	textCamel: named((words) =>
		words
			.map((word, index) => (index === 0 ? lower(word) : capital(word)))
			.join(''),
	),
	textPascal: joined('', capital),
	textSnake: joined('_', lower),
	textConstant: joined('_', upper),
	textKebab: joined('-', lower),
	textDot: joined('.', lower),
	textSwap: (text) =>
		text.replaceAll(/\p{L}/gu, (letter) =>
			letter === lower(letter) ? upper(letter) : lower(letter),
		),
	textNormalize: normalized,
	textAccents: (text) => withoutAccents(text),
	textAccentsButEnye: (text) => withoutAccents(text, true),
	textQuotes: withoutQuotes,
	// with an emoji goes what joins it and what gives it its colour
	textSymbols: (text) =>
		['\u200d', '\u20e3', '\ufe0f'].reduce(
			(left, mark) => left.replaceAll(mark, ''),
			text.replaceAll(/[\p{P}\p{S}]/gu, ''),
		),
	textPlain: (text) =>
		text
			.replaceAll(/[´ʼ‘’‚‛′]/gu, "'")
			.replaceAll(/[«»“”„‟″]/gu, '"')
			.replaceAll(/[‐‑‒–—―−]/gu, '-')
			.replaceAll('…', '...')
			.replaceAll(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/gu, ' '),
	textSlug: byLine((line) =>
		lower(normalized(line))
			.replaceAll(/[^\p{L}\p{M}\p{N}]+/gu, '-')
			.replaceAll(/^-|-$/gu, ''),
	),
	textTrim: byLine((line) => line.trim()),
	textCollapse: (text) => text.replaceAll(/[^\S\n]+/gu, ' '),
	textInvisible: (text) =>
		text.replaceAll(INVISIBLE, '').replaceAll(LOOSE_JOINERS, ''),
	textToBase64: toBase64,
	textFromBase64: fromBase64,
	textToUrl: attempt(encodeURIComponent),
	textFromUrl: attempt(decodeURIComponent),
	textToHtml: (text) =>
		text.replaceAll(/["&'<>]/gu, (letter) => HTML[letter]!),
	textFromHtml: fromHtml,
	textToJson: (text) => JSON.stringify(text).slice(1, -1),
	textFromJson: fromJson,
};

const inOrder = (lines: readonly string[]) => {
	const { compare } = new Intl.Collator(undefined, { numeric: true });

	return lines.toSorted(compare);
};

/** What each action does to some whole lines. */
export const LINES = {
	textJoin: (lines: readonly string[]) => [
		lines
			.map((line, index) => (index === 0 ? line.trimEnd() : line.trim()))
			.filter((line, index) => index === 0 || line !== '')
			.join(' '),
	],
	textNoEmpty: (lines: readonly string[]) =>
		lines.filter((line) => line.trim() !== ''),
	textNumber: (lines: readonly string[]) =>
		lines.map((line, index) => `${index + 1}. ${line}`),
	textSort: inOrder,
	textSortDown: (lines: readonly string[]) => inOrder(lines).toReversed(),
	textUnique: (lines: readonly string[]) => [...new Set(lines)],
} as const satisfies Partial<
	Record<TextAction, (lines: readonly string[]) => string[]>
>;

/**
 * Whether an action is of whole lines, and not of a part of one.
 *
 * @param action - the action
 *
 * @returns whether it is
 */
export const isOfLines = (action: TextAction): action is keyof typeof LINES =>
	Object.hasOwn(LINES, action);
