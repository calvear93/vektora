import { atom, useAtomValue } from 'jotai';
import { unwrap } from 'jotai/utils';
import { type IconWords } from './icon-catalog.ts';

const NONE: readonly IconWords[] = [];
const wordsAtom = unwrap(
	atom(async () => {
		const { default: words } = await import('./more-icons.words.json');

		return words as unknown as readonly IconWords[];
	}),
	(words) => words ?? NONE,
);

/**
 * What the icons beyond the catalogue are called, read the first time they are asked for.
 *
 * @returns their words; none until they are read
 */
export const useIconWords = () => useAtomValue(wordsAtom);
