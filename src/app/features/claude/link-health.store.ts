import { atom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { errorWords } from '../../ipc/error-words.ts';
import { type ClaudePlugin } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configInfoAtom } from '../../store/config.store.ts';

/** How long what was found is good for another window, in milliseconds. */
const FRESH = 10 * 60_000;

interface KnownLink {
	/** The version of the app that asked: another one writes other files. */
	app: string;
	at: number;
	plugin: ClaudePlugin;
}

/** How the plugin was the last time it was asked, for every window and the next run. */
const knownLinkAtom = atomWithStorage<KnownLink | null>(
	'vektora.claude.link',
	null,
	undefined,
	{ getOnInit: true },
);

/** The version of Claude a session opened by hand was last seen connected with. */
export const provenVersionAtom = atomWithStorage(
	'vektora.claude.proven',
	'',
	undefined,
	{ getOnInit: true },
);

/** How the plugin is in Claude, as it was last asked. */
export const linkPluginAtom = atom((get) => get(knownLinkAtom)?.plugin);

/** Whether Claude is being asked, or changed. */
export const linkBusyAtom = atom<'change' | 'check' | null>(null);

/** Why it could not be asked or changed; empty when it could. */
export const linkProblemAtom = atom('');

const workAtom = atom(
	null,
	async (
		get,
		set,
		kind: 'change' | 'check',
		work: () => Promise<ClaudePlugin>,
	) => {
		if (get(linkBusyAtom)) return false;

		set(linkBusyAtom, kind);
		set(linkProblemAtom, '');

		try {
			const plugin = await work();

			set(knownLinkAtom, {
				app: get(configInfoAtom)?.version ?? '',
				at: Date.now(),
				plugin,
			});

			return true;
		} catch (error) {
			set(linkProblemAtom, errorWords(error));

			return false;
		} finally {
			set(linkBusyAtom, null);
		}
	},
);

/** Asks Claude how the plugin is. It starts Claude for a moment. */
export const checkLinkAtom = atom(null, (_get, set) =>
	set(workAtom, 'check', () => ipc().claude.plugin()),
);

/** Asks it as a window opens, unless another one of this version just did. */
export const checkLinkOnceAtom = atom(null, async (get, set) => {
	const known = get(knownLinkAtom);

	if (
		known?.app === get(configInfoAtom)?.version &&
		Date.now() - (known?.at ?? 0) < FRESH
	)
		return;

	await set(checkLinkAtom);
});

/** Installs the plugin or puts it right, or takes it away: the person asked for it. */
export const changeLinkAtom = atom(null, (_get, set, install: boolean) =>
	set(workAtom, 'change', () => ipc().claude.pluginChange(install)),
);
