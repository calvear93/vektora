import { useAtomValue } from 'jotai';
import { configOf } from '../../store/config.store.ts';
import { readStatusLook } from './status-look.model.ts';

const windowAtom = configOf('window');

/**
 * How the status bar tells things, as the settings say.
 *
 * @returns its look
 */
export const useStatusLook = () =>
	readStatusLook(useAtomValue(windowAtom)?.window.statusBar);
