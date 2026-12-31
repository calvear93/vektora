import { folderName } from '../tabs.model.ts';

/** What a thing is told by where its name does not fit, and the name it was made from. */
export interface Monogram {
	letters: string;
	name: string;
}

/**
 * Where a name is parted in words: at what is not a letter, at a capital in it, and
 * after an acronym (`HTTPServer`).
 */
const WORDS =
	/[^\p{L}\p{N}]+|(?<=\p{Ll})(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u;

/** Words that join others, and tell nothing by themselves. */
const JOINING = new Set(
	'a an and de del el en for la las los of para the to y'.split(' '),
);

/** Words that every harness has in its name: they tell none of them apart. */
const OF_HARNESSES = new Set(['ai', 'harness', 'harnesses']);

/** What many words written as one end with: `front|end`, `git|hub`, `down|beat`. */
const TAILS =
	/^(?<head>\p{L}{3,})(?<tail>base|beat|board|book|box|cast|craft|desk|end|flow|forge|hub|kit|labs?|line|link|log|map|pad|point|press|room|server|service|shop|space|stack|store|stream|time|tools?|view|ware|watch|web|works?)$/iu;

/** Folders that most projects have: their name alone does not say of which. */
const COMMON_FOLDERS = new Set(
	'bin build code core dist docs e2e lib libs main packages public scripts source src test tests tools'.split(
		' ',
	),
);

/** Folders that hold projects: their name says nothing of what is in them. */
const SHELVES = new Set(
	'code desktop documents harnesses libraries projects repos repositories source work'.split(
		' ',
	),
);

/** The folder of a person, where a terminal opens when it is told no other. */
const HOME =
	/^(?:~|(?:[a-z]:)?[/\\](?:home|users)[/\\][^/\\]+|[/\\]root)[/\\]?$/iu;

/** A word that is a number or a version: `2`, `v3`. */
const NUMBER = /^v?(?<figures>\d+)$/iu;

/**
 * The words that tell a name: without the ones that only join, or that every harness
 * has, as long as one is left. A single word made of two is read as both.
 *
 * @param name - the name
 *
 * @returns its words
 */
const wordsOf = (name: string) => {
	const all = name.split(WORDS).filter(Boolean);
	const isHarness = all.some((word) => /^harness(?:es)?$/iu.test(word));
	const telling = all.filter((word) => {
		const plain = word.toLowerCase();

		return !JOINING.has(plain) && !(isHarness && OF_HARNESSES.has(plain));
	});
	const words = telling.length > 0 ? telling : all;
	const parted = words.length === 1 ? TAILS.exec(words[0]!) : null;

	return parted?.groups
		? [parted.groups['head']!, parted.groups['tail']!]
		: words;
};

/** The letter a word gives; the last figure of a number, which tells it from the next. */
const initial = (word: string) =>
	NUMBER.exec(word)?.groups?.['figures']?.at(-1) ?? [...word][0]!;

/**
 * Every pair of letters a name can be told by, the ones that tell it best first: those
 * of its words, then the ones inside them, consonants before vowels.
 *
 * @param name - the name
 *
 * @returns the pairs, the first letter a capital; empty without a name
 */
const pairsOf = (name: string) => {
	// so short that it is its own mark: as the person wrote it
	const short = name.trim();

	if (/^[\p{L}\p{N}]{2}$/u.test(short) && short === short.toUpperCase())
		return [short];

	const words = wordsOf(name);
	const [first, ...rest] = words;

	if (!first) return [];

	const one = [...first][0]!;
	const inside = [...first].slice(1);
	const consonants = inside.filter(
		(letter) => !/[aeiouáéíóúü]/iu.test(letter),
	);
	const seconds = [
		...rest.map(initial),
		...(rest.length > 0 ? [] : inside.slice(0, 1)),
		...rest.flatMap((word) => [...word].slice(1)),
		...consonants,
		...inside,
	];
	const pairs = seconds.map((two) => one.toUpperCase() + two.toLowerCase());

	return pairs.length > 0 ? [...new Set(pairs)] : [one.toUpperCase()];
};

/**
 * Two letters that stand for a name where it does not fit: the first of its first two
 * words that tell something, or the first two of the only one.
 *
 * @param name - the name of a folder, a tab or a group
 *
 * @returns the letters, the first one a capital; empty without a name
 */
export const monogram = (name: string) => pairsOf(name)[0] ?? '';

/**
 * What a folder is called where it is told by two letters: its name, after the one of
 * what it is in when most projects have a folder called that (`vektora src`).
 *
 * @param path - the folder
 *
 * @returns its name; empty without a folder, and for the one of the person, which says
 *   nothing of what is done in it
 */
export const placeName = (path: string | undefined) => {
	if (!path || HOME.test(path)) return '';

	const name = folderName(path);
	const parent = path.split(/[/\\]/u).filter(Boolean).at(-2);
	const isTelling =
		parent &&
		!/^(?:~|[a-z]:)$/iu.test(parent) &&
		!SHELVES.has(parent.toLowerCase());

	return isTelling && COMMON_FOLDERS.has(name.toLowerCase())
		? `${parent} ${name}`
		: name;
};

/**
 * The letters of several things that are seen together, no two alike: one whose best
 * letters are taken gets its next ones, and one called the same as another a number.
 * What had letters keeps them while its name is the same, so nothing changes under the
 * eyes of the person when another thing opens, closes or moves.
 *
 * @param items - the things, in the order they are seen
 * @param held - the letters they had
 *
 * @returns the letters of each; the ones that were held when nothing changed
 */
export const monogramsOf = (
	items: ReadonlyArray<{ id: string; name: string }>,
	held: ReadonlyMap<string, Monogram> = new Map(),
): ReadonlyMap<string, Monogram> => {
	const taken = new Set<string>();
	const kept = new Map<string, Monogram>();

	for (const { id, name } of items) {
		const before = held.get(id);

		if (before?.name !== name || taken.has(before.letters)) continue;

		kept.set(id, before);
		if (before.letters) taken.add(before.letters);
	}

	if (kept.size === items.length && held.size === items.length) return held;

	const names = new Set([...kept.values()].map(({ name }) => name));

	return new Map(
		items.map(({ id, name }) => {
			const before = kept.get(id);

			if (before) return [id, before];

			const pairs = pairsOf(name);
			const best = pairs[0] ?? '';
			const numbered = Array.from(
				{ length: 8 },
				(_, index) =>
					[...best].slice(0, 1).join('') + String(index + 2),
			);
			const letters = best
				? ([
						...(names.has(name) ? [] : pairs),
						...numbered,
						...pairs,
					].find((pair) => !taken.has(pair)) ?? best)
				: '';

			names.add(name);
			taken.add(letters);

			return [id, { letters, name }];
		}),
	);
};
