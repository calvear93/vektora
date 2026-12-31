import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { tidyPath } from '../../files/files.model.ts';

/** How many files are remembered as ones that may use the internet. */
const REMEMBERED = 50;

/**
 * The pages that may bring things from other machines, each with the version of its file
 * it was allowed for: once the file is another one, it is asked again. Remembered.
 */
export const onlinePagesAtom = atomWithStorage<Record<string, string>>(
	'vektora.pages-online',
	{},
	undefined,
	{ getOnInit: true },
);

/** Remembers that a page may use the internet, or forgets it when there is no version. */
export const rememberOnlineAtom = atom(
	null,
	(get, set, { path, stamp }: { path: string; stamp: string | null }) => {
		const key = tidyPath(path).toLowerCase();
		const others = Object.entries(get(onlinePagesAtom)).filter(
			([known]) => known !== key,
		);

		set(
			onlinePagesAtom,
			Object.fromEntries(
				stamp === null
					? others
					: [...others.slice(1 - REMEMBERED), [key, stamp]],
			),
		);
	},
);
