import { atom, useAtomValue, useSetAtom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { useEffect, useMemo } from 'react';
import { ipc } from '../../ipc/ipc.ts';
import {
	type SpellingLanguage,
	type SpellingWords,
} from '../../ipc/ipc.model.ts';
import { configOf } from '../../store/config.store.ts';
import { plainWord, type SpellingPlace } from './spelling.model.ts';

const LANGUAGES: readonly SpellingLanguage[] = ['es', 'en'];

/** How many files are remembered with words that are passed over. */
const FILES = 200;

/** The words that are right for the person, and for the project of each path. */
const wordsAtom = atom<ReadonlyMap<string, SpellingWords>>(new Map());

/** The words of the person alone. */
export const ownWordsAtom = atom((get) => get(wordsAtom).get('')?.own ?? []);

/** Reads the words that are right where a file, or a folder, is. */
export const readWordsAtom = atom(null, async (_, set, path: string) => {
	const found = await ipc()
		.spelling.words(path || null)
		.catch(() => null);

	if (found) set(wordsAtom, (now) => new Map(now).set(path, found));
});

/** Adds a word to the ones of the person, or of the project; or takes it out. */
export const keepWordAtom = atom(
	null,
	async (
		get,
		set,
		asked: {
			isKept: boolean;
			isProject: boolean;
			path: string;
			word: string;
		},
	) => {
		const found = await ipc().spelling.keep({
			...asked,
			path: asked.path || null,
		});
		const next = new Map(get(wordsAtom));

		// the ones of the person are right everywhere; the project's, in all its files
		for (const [path, words] of next)
			next.set(path, {
				...words,
				own: found.own,
				project:
					words.folder && words.folder === found.folder
						? found.project
						: words.project,
			});
		if (!next.has(''))
			next.set('', { ...found, folder: '', others: [], project: [] });

		set(wordsAtom, next.set(asked.path, found));
	},
);

const ignoredAtom = atomWithStorage<Record<string, readonly string[]>>(
	'vektora.spelling.ignored',
	{},
	undefined,
	{ getOnInit: true },
);

/** Passes over a word in a file, or no longer. */
export const ignoreWordAtom = atom(
	null,
	(
		get,
		set,
		{
			isIgnored,
			path,
			word,
		}: { isIgnored: boolean; path: string; word: string },
	) => {
		const { [path]: words = [], ...others } = get(ignoredAtom);
		const rest = words.filter((one) => one !== plainWord(word));

		set(
			ignoredAtom,
			Object.fromEntries(
				[
					...Object.entries(others),
					[
						path,
						isIgnored ? [...rest, plainWord(word)] : rest,
					] as const,
				]
					.filter(([, kept]) => kept.length > 0)
					.slice(-FILES),
			),
		);
	},
);

/** How a text is checked. */
export interface Spelling {
	/** The folder of the project; empty out of one. */
	folder: string;
	languages: readonly SpellingLanguage[];
	path: string;
	/** The words that are right besides the ones of the dictionaries. */
	right: ReadonlySet<string>;
}

/**
 * How the text of a place is checked, as the settings say.
 *
 * @param place - where it is; nothing for a text that never is
 * @param path - the file, or the folder it is about
 *
 * @returns how; nothing when it is not
 */
export const useSpelling = (
	place: SpellingPlace | undefined,
	path = '',
): Spelling | undefined => {
	const config = useAtomValue(configOf('spelling'))?.spelling;
	const words = useAtomValue(wordsAtom).get(path);
	const ignored = useAtomValue(ignoredAtom)[path];
	const read = useSetAtom(readWordsAtom);
	const asked = LANGUAGES.filter((one) =>
		config?.languages.includes(one),
	).join();
	const isOn = Boolean(
		place && config?.enabled && config[place] && asked !== '',
	);

	useEffect(() => {
		if (isOn) void read(path);
	}, [isOn, path, read]);

	return useMemo(
		() =>
			// what is right is known before anything is marked
			isOn && words
				? {
						folder: words.folder,
						languages: asked.split(',') as SpellingLanguage[],
						path,
						right: new Set(
							[
								...words.own,
								...words.project,
								...words.others,
								...(ignored ?? []),
							].map(plainWord),
						),
					}
				: undefined,
		[asked, ignored, isOn, path, words],
	);
};
