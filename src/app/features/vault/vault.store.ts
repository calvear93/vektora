import { toast } from '#libs/ui-core';
import { atom } from 'jotai';
import { errorWords } from '../../ipc/error-words.ts';
import { type VaultState } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { type GitStatus } from '../git/git.model.ts';

/** Which folder the settings are in; nothing before it was asked for. */
export const vaultAtom = atom<VaultState | null>(null);

/** How the folder that was chosen stands with git; nothing when it is no repository. */
export const vaultStatusAtom = atom<GitStatus | null>(null);

/** Reads again where the settings are, and how their folder stands with git. */
export const loadVaultAtom = atom(null, async (_get, set) => {
	try {
		const state = await ipc().vault.state();

		set(vaultAtom, state);
		set(
			vaultStatusAtom,
			state.next && !state.isMissing
				? await ipc().git.status(state.next)
				: null,
		);
	} catch (error) {
		toast(errorWords(error), { tone: 'danger' });
	}
});
