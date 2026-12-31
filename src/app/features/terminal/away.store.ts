import { atom } from 'jotai';
import { type Away } from './follow.model.ts';

/** The terminals the person is reading over their last line, by their pane. */
export const awayPanesAtom = atom<Record<string, Away>>({});
