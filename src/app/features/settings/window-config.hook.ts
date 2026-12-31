import { useAtomValue, useSetAtom } from 'jotai';
import { type WindowConfig } from '../../ipc/ipc.model.ts';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';

/**
 * The settings of the window, and the way to change some of them.
 *
 * @returns both; nothing until the settings were read
 */
export const useWindowConfig = () => {
	const window = useAtomValue(draftOf('window'))?.window;
	const updateConfig = useSetAtom(updateDraftAtom);
	const setWindow = (change: Partial<WindowConfig>) =>
		void updateConfig((current) => ({
			...current,
			window: { ...current.window, ...change },
		}));

	return [window, setWindow] as const;
};
