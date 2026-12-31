import { atom } from 'jotai';
import { type DropPlace } from './drop.model.ts';

/** What is held over the app, and where it would go. */
export interface HeldFiles {
	/** How many they are, when it is known. */
	count: number;
	/** What lights up; nothing for the whole window. */
	box?: { height: number; left: number; top: number; width: number };
	/** Where they would go; nothing where they cannot be let go. */
	place?: DropPlace;
}

/** The files held over the app; nothing while there are none. */
export const heldFilesAtom = atom<HeldFiles | null>(null);
