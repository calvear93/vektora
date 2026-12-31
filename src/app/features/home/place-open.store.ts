import { atom } from 'jotai';
import { ipc } from '../../ipc/ipc.ts';
import {
	activeProviderAtom,
	harnessesAtom,
	openClaudeAtom,
	startAgentAtom,
} from '../agents/agents.store.ts';
import { folderKey } from '../workspace/folder-look.model.ts';
import { openTerminalAtom } from '../workspace/workspace.store.ts';
import { type Place } from './places.model.ts';

/**
 * Opens a folder again: with an agent, the one of its harness when it is one, or with
 * only a terminal. It gives whether the folder could be read.
 */
export const openPlaceAtom = atom(
	null,
	async (get, set, { kind, path }: Place) => {
		try {
			await ipc().files.list(path);
		} catch {
			return false;
		}

		const harness = get(harnessesAtom)?.find(
			(other) => folderKey(other.path) === folderKey(path),
		);
		// without Claude there is still the terminal
		const isAgent = kind === 'agent' && get(activeProviderAtom);

		if (harness)
			await set(startAgentAtom, {
				harness,
				opening: isAgent ? 'claude' : 'terminal',
			});
		else if (isAgent) await set(openClaudeAtom, { folder: path });
		else set(openTerminalAtom, undefined, path);

		return true;
	},
);
