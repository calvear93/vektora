import {
	dropPreferences,
	heldPreferences,
	holdPreferences,
	keepPreferences,
	releasePreferences,
} from '#libs/ui-core';
import { atom } from 'jotai';
import { ipc } from '../../ipc/ipc.ts';
import { type ClaudeOptions } from '../../ipc/ipc.model.ts';
import {
	applyHeldAtom,
	dropHeldAtom,
	heldPlacesAtom,
	holdConfigAtom,
	releaseConfigAtom,
} from '../../store/config.store.ts';
import { type OptionChanges } from '../claude/options/claude-options.model.ts';
import { refreshScheduleAtom } from '../tasks/schedule.store.ts';

/** The settings of Claude Code of an account: what its file says, and what will. */
export interface ClaudeDraft {
	changes: OptionChanges;
	read: ClaudeOptions;
}

/** By account; the main one has no name. */
export const claudeDraftsAtom = atom<Readonly<Record<string, ClaudeDraft>>>({});

/** Takes back all that was changed and not applied. */
export const discardSettingsAtom = atom(null, (get, set) => {
	set(dropHeldAtom);
	dropPreferences();
	set(
		claudeDraftsAtom,
		Object.fromEntries(
			Object.entries(get(claudeDraftsAtom)).map(([id, { read }]) => [
				id,
				{ changes: {}, read },
			]),
		),
	);
});

const isOpenAtom = atom(false);

/**
 * Whether the settings window is open. While it is, what is changed there waits: the app
 * stays as it is until it is applied. Closed by this alone, what was not applied
 * is taken back; `closeSettingsAtom` asks first.
 */
export const settingsOpenAtom = atom(
	(get) => get(isOpenAtom),
	(get, set, isOpen: boolean) => {
		if (get(isOpenAtom) === isOpen) return;

		if (isOpen) {
			set(holdConfigAtom);
			holdPreferences();
		} else {
			set(discardSettingsAtom);
			set(releaseConfigAtom);
			releasePreferences();
			set(claudeDraftsAtom, {});
		}
		set(isOpenAtom, isOpen);
	},
);

/** Whether something is changed and not applied. */
export const hasPendingAtom = atom(
	null,
	(get): boolean =>
		get(heldPlacesAtom).length > 0 ||
		heldPreferences().length > 0 ||
		Object.values(get(claudeDraftsAtom)).some(
			({ changes }) => Object.keys(changes).length > 0,
		),
);

/** Something that could not be applied: it stays to be, with its reason. */
export interface ApplyProblem {
	error: unknown;
	/** Of the settings of the app, or of the ones of Claude Code of an account. */
	of: 'app' | { account: string };
}

export interface Applied {
	/** Whether a file of Claude Code was written. */
	hasClaude: boolean;
	problems: ApplyProblem[];
}

/** How far the changes are being applied, from 0 to 1; nothing while they are not. */
export const applyingAtom = atom<number | null>(null);

/**
 * Writes all that was changed: the settings of the app, the look of the kit and the
 * files of Claude Code. What cannot be written stays to be applied, and the rest is.
 */
export const applySettingsAtom = atom(
	null,
	async (get, set): Promise<Applied> => {
		const problems: ApplyProblem[] = [];
		const accounts = Object.entries(get(claudeDraftsAtom)).filter(
			([, { changes }]) => Object.keys(changes).length > 0,
		);
		// the settings of the app and the look are one step, and each account another
		const steps = accounts.length + 1;
		let hasClaude = false;

		set(applyingAtom, 0);

		try {
			if (get(heldPlacesAtom).length > 0) {
				try {
					await set(applyHeldAtom);
				} catch (error) {
					problems.push({ error, of: 'app' });
				}
			}

			keepPreferences();
			// whether it stays in the tray is told to the system
			await set(refreshScheduleAtom);
			set(applyingAtom, 1 / steps);

			for (const [at, [id, { changes, read }]] of accounts.entries()) {
				const account = id || undefined;
				let next: ClaudeDraft;

				try {
					next = {
						changes: {},
						read: await ipc().claude.setOptions(
							changes,
							read.stamp,
							account,
						),
					};
					hasClaude = true;
				} catch (error) {
					problems.push({ error, of: { account: id } });
					// what the person sees is what is there now; their changes stay
					next = {
						changes,
						read: await ipc()
							.claude.options(account)
							.catch(() => read),
					};
				}

				set(claudeDraftsAtom, (drafts) => ({ ...drafts, [id]: next }));
				set(applyingAtom, (at + 2) / steps);
			}
		} finally {
			set(applyingAtom, null);
		}

		return { hasClaude, problems };
	},
);

/** Who waits to know whether the settings may be closed. */
export const closingAtom = atom<((isClosed: boolean) => void) | null>(null);

/**
 * Closes the settings; with something to apply, the person says what to do with it.
 * Gives whether they were closed: who goes elsewhere stays when they were not.
 */
export const closeSettingsAtom = atom(null, (get, set): Promise<boolean> => {
	if (!get(settingsOpenAtom)) return Promise.resolve(true);

	if (!set(hasPendingAtom)) {
		set(settingsOpenAtom, false);

		return Promise.resolve(true);
	}

	return new Promise<boolean>((resolve) => {
		set(closingAtom, () => resolve);
	});
});
