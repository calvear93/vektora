import { atom } from 'jotai';
import { type OwnTool } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { updateConfigAtom } from '../../store/config.store.ts';
import { closeSettingsAtom } from '../settings/settings-draft.store.ts';
import { openDocumentAtom } from '../workspace/workspace.store.ts';

/** The tools of the person; nothing until they are read. */
export const ownToolsAtom = atom<OwnTool[] | null>(null);

/** Reads the tools again. Their code is only run to know what each says of itself. */
export const loadToolsAtom = atom(null, async (_get, set) => {
	set(
		ownToolsAtom,
		await ipc()
			.tools.list()
			.catch(() => []),
	);
});

/** Says yes to the code of a tool that was shown, or takes that yes back. */
export const trustToolAtom = atom(
	null,
	async (
		_get,
		set,
		{ file, hash }: { file: string; hash: string | null },
	) => {
		await set(updateConfigAtom, (config) => {
			const { [file]: _, ...others } = config.agents.approvedTools;

			return {
				...config,
				agents: {
					...config.agents,
					approvedTools: hash ? { ...others, [file]: hash } : others,
				},
			};
		});
		await set(loadToolsAtom);
	},
);

/** Opens the file of a tool to change it, out of the settings. */
export const editToolAtom = atom(null, async (_get, set, path: string) => {
	if (await set(closeSettingsAtom)) set(openDocumentAtom, { path });
});
