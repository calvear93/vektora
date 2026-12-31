import { atom } from 'jotai';

/** The windows that are opened over the app to look for something and work on it. */
export type BoardId = 'agents' | 'flows' | 'history' | 'prompts' | 'themes';

/** The one that is open; none, no window. One at a time. */
export const boardAtom = atom<BoardId | null>(null);
