import { atomWithStorage } from 'jotai/utils';

/**
 * Whether the person asked not to be disturbed: nothing blinks, sounds nor is told by the
 * system; what happens is listed all the same. Remembered, and shared by the windows.
 */
export const quietAtom = atomWithStorage('vektora.quiet', false);
