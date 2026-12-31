import { type HexColor, parseHex } from '#libs/ui-core';
import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';

/** How many of the colours used last are offered. */
const KEPT = 8;

const storedAtom = atomWithStorage<readonly HexColor[]>('vektora.colors', []);

/** The colours chosen last that are not of the palette, the last one first. */
export const recentColorsAtom = atom(
	(get) => get(storedAtom),
	(get, set, color: string) => {
		const hex = parseHex(color);

		if (hex)
			set(
				storedAtom,
				[
					hex,
					...get(storedAtom).filter((other) => other !== hex),
				].slice(0, KEPT),
			);
	},
);
