import { atom } from 'jotai';

/** The request whose code is on show; nothing with none. */
export const codeAskAtom = atom<{ index: number; path: string } | null>(null);

/** Whether something of another program is being imported, and its text once read. */
export const importAskAtom = atom<{ text?: string } | null>(null);

/** The file whose requests are told what they share; nothing with none. */
export const commonAskAtom = atom<{ path: string } | null>(null);

/** Whether the cookies are on show. */
export const cookiesAskAtom = atom(false);
