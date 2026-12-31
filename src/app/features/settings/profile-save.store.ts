import { atom } from 'jotai';
import { type ShellProfile } from '../../ipc/ipc.model.ts';
import { configAtom } from '../../store/config.store.ts';
import { refreshCwdAtom, workspaceAtom } from '../workspace/workspace.store.ts';
import { profileOfPane } from './profiles.model.ts';

/** The profile a terminal is being saved as, while its form is open. */
export const savingProfileAtom = atom<ShellProfile | null>(null);

/**
 * Opens the form that saves a terminal as a profile: what it runs, in the folder it
 * is in now, with the name and the look of its tab. The system is asked where the
 * terminal is first, for a shell that does not say it itself.
 */
export const saveAsProfileAtom = atom(
	null,
	async (get, set, paneId: string) => {
		await set(refreshCwdAtom, paneId);

		const tab = get(workspaceAtom).tabs.find(({ panes }) =>
			panes.some(({ id }) => id === paneId),
		);
		const pane = tab?.panes.find(({ id }) => id === paneId);

		if (!tab || pane?.kind !== 'terminal') return;

		set(
			savingProfileAtom,
			profileOfPane(tab, pane, get(configAtom)?.shells ?? []),
		);
	},
);
