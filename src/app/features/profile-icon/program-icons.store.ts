import { atom } from 'jotai';
import { ipc } from '../../ipc/ipc.ts';
import { configAtom, configSaved } from '../../store/config.store.ts';

/**
 * The icons of the programs the app has no drawing for, as images, by the command
 * of their profile; `null` for one with none, or that is being asked for.
 */
export const programIconsAtom = atom<Readonly<Record<string, string | null>>>(
	{},
);

/** Asks for the icon of the program of a command some profile runs, once. */
export const loadProgramIconAtom = atom(
	null,
	async (get, set, command: string) => {
		const profile = get(configAtom)?.shells.find(
			(shell) => shell.command === command,
		);

		if (!profile || command in get(programIconsAtom)) return;

		set(programIconsAtom, { ...get(programIconsAtom), [command]: null });

		// the core reads the command of the profile as it was saved
		await configSaved();

		const icon = await ipc()
			.profileIcon(profile.id)
			.catch(() => null);

		set(programIconsAtom, { ...get(programIconsAtom), [command]: icon });
	},
);
