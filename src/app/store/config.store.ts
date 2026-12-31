import { errorWords } from '../ipc/error-words.ts';
import { toast } from '#libs/ui-core';
import { type Atom, atom } from 'jotai';
import { selectAtom } from 'jotai/utils';
import { type Config, type ConfigInfo } from '../ipc/ipc.model.ts';
import { ipc } from '../ipc/ipc.ts';
import { changedPlaces, putBack, rebased } from './config-draft.model.ts';

/** The settings the app follows, as they are written; `null` until the core has given them. */
export const configAtom = atom<Config | null>(null);

/**
 * The settings with what was changed in their window and not applied, while it is open:
 * nothing else of the app reads them. `null` the rest of the time.
 */
const draftAtom = atom<Config | null>(null);

/** The settings as their window shows them: the draft, or what is written when it is closed. */
export const draftConfigAtom = atom((get) => get(draftAtom) ?? get(configAtom));

/** Whether what is changed in the settings waits to be applied. */
export const isHeldAtom = atom((get) => get(draftAtom) !== null);

/** What is done once the changes are applied, or taken back: whichever comes first. */
let settling: Array<() => unknown> = [];

const settle = async () => {
	const jobs = settling;

	settling = [];
	for (const job of jobs) await job();
};

/**
 * Has something done when the changes of the draft are applied or taken back: to forget
 * what nobody names any more, to read again what depends on them. With no draft it is
 * done at once.
 */
export const onSettledAtom = atom(
	null,
	async (get, _set, job: () => unknown) => {
		if (get(draftAtom)) settling.push(job);
		else await job();
	},
);

/** Has the changes of the settings kept apart, from now on. */
export const holdConfigAtom = atom(null, (get, set) =>
	set(draftAtom, get(configAtom)),
);

/** Ends the draft. What was not applied goes with it. */
export const releaseConfigAtom = atom(null, (_get, set) => {
	set(draftAtom, null);
	void settle();
});

/** The places changed and not applied. */
export const heldPlacesAtom = atom((get) => {
	const draft = get(draftAtom);

	return draft ? changedPlaces(get(configAtom), draft) : [];
});

/** Takes back what was changed and not applied: all of it, or only some places. */
export const dropHeldAtom = atom(
	null,
	(get, set, places?: ReadonlyArray<readonly string[]>) => {
		const draft = get(draftAtom);
		const config = get(configAtom);

		if (!draft || !config) return;

		set(draftAtom, places ? putBack(draft, config, places) : config);
		if (!places) void settle();
	},
);

/** Takes the settings another window wrote; what is not applied here stays over them. */
export const adoptConfigAtom = atom(null, (get, set, next: Config) => {
	const draft = get(draftAtom);

	if (draft) set(draftAtom, rebased(get(configAtom)!, draft, next));
	set(configAtom, next);
});

/** Gives some parts of the settings of an atom, each set of them made once. */
const partsOf = (from: Atom<Config | null>) => {
	const parts = new Map<string, Atom<unknown>>();

	return <Key extends keyof Config>(
		...keys: [Key, ...Key[]]
	): Atom<Pick<Config, Key> | null> => {
		const name = keys.join();
		const known = parts.get(name);

		if (known) return known as Atom<Pick<Config, Key> | null>;

		const made = selectAtom(
			from,
			(config): Pick<Config, Key> | null => config,
			(one, other) =>
				one === other ||
				(one !== null &&
					other !== null &&
					keys.every((key) => one[key] === other[key])),
		);

		parts.set(name, made);

		return made;
	};
};

/**
 * Some parts of the settings, for what is on screen all the time: who reads them is
 * drawn again when one of those changes, and not with any other setting.
 *
 * @param keys - the parts, always the same ones in the same place
 *
 * @returns their atom; `null` until the core has given the settings
 */
export const configOf = partsOf(configAtom);

/** The same of the settings as their window shows them. */
export const draftOf = partsOf(draftConfigAtom);

/** Where the settings live, and why they could not be read when they could not. */
export const configInfoAtom = atom<ConfigInfo | null>(null);

/** Reads the settings from the core, once, when the app starts. */
export const loadConfigAtom = atom(null, async (_get, set) => {
	// a page loaded again starts clean: nothing of its earlier life runs on unseen
	await ipc().workspaceReset();

	const [config, info] = await Promise.all([
		ipc().configGet(),
		ipc().configInfo(),
	]);

	set(configAtom, config);
	set(configInfoAtom, info);
});

/**
 * How long after a write the changes of the settings are gathered before the next one.
 * A change alone is written at once.
 */
const SAVE_DELAY = 200;

let saving: Promise<unknown> = Promise.resolve();
/** When the settings were last written. */
let writtenAt = -SAVE_DELAY;
/** The settings that wait to be written, and the save they will be part of. */
let waiting:
	| {
			config: Config;
			done: Promise<void>;
			timer: ReturnType<typeof setTimeout>;
			write: () => void;
	  }
	| undefined;

/** Why the last save failed; nothing when it did not. */
let failure: { error: unknown } | undefined;
/** How many forms wait for a save. */
let forms = 0;

/** Writes now what waits to be written. */
const flush = () => waiting?.write();

/**
 * The last save of the settings, for what asks the core about something they say.
 * What waits to be written is written first.
 *
 * @returns it resolves once the core has them; a save that failed counts as done
 */
export const configSaved = () => {
	flush();

	return saving;
};

// a page that goes away writes what it holds
globalThis.addEventListener?.('pagehide', flush);

/**
 * Changes the settings and writes them now, also while their window is open. The interface
 * follows at once, and so does the file; changes that come one right after another (a
 * slider that is dragged tells of each step) are written together, a moment later. A
 * save that fails is told, and the change stays for this session.
 */
export const updateConfigAtom = atom(
	null,
	(get, set, change: (config: Config) => Config): Promise<void> => {
		const current = get(configAtom);
		const draft = get(draftAtom);

		if (!current) return Promise.resolve();

		const next = change(current);

		// what is not applied stays in the draft, over what is written now
		if (draft) set(draftAtom, rebased(current, draft, next));
		set(configAtom, next);

		if (waiting) {
			waiting.config = next;

			return waiting.done;
		}

		let write = () => {};
		const done = new Promise<void>((resolve) => {
			write = () => {
				const batch = waiting;

				if (!batch) return;

				clearTimeout(batch.timer);
				waiting = undefined;
				writtenAt = performance.now();

				const save = ipc().configSet(batch.config);

				saving = save.catch(() => undefined);
				void save
					.then(
						() => {
							failure = undefined;
						},
						(error: unknown) => {
							failure = { error };
							// a form that waits for it tells it itself
							if (forms === 0)
								toast(errorWords(error), { tone: 'danger' });
						},
					)
					.then(() => resolve());
			};
		});

		// the first of a run goes at once; the ones that come right after it (a slider
		// that is dragged) wait, and are written together
		const wait = Math.max(0, writtenAt + SAVE_DELAY - performance.now());

		waiting = {
			config: next,
			done,
			timer: setTimeout(() => write(), wait),
			write: () => write(),
		};
		if (wait === 0) write();

		return done;
	},
);

/**
 * Changes the settings from their window: nothing of the app changes until it is applied.
 * With that window closed (a form of its own that is used elsewhere) they are written.
 */
export const updateDraftAtom = atom(
	null,
	(get, set, change: (config: Config) => Config): Promise<void> => {
		const draft = get(draftAtom);

		if (!draft) return set(updateConfigAtom, change);

		set(draftAtom, change(draft));

		return Promise.resolve();
	},
);

/**
 * Changes and writes the settings for a form: when they cannot be saved the change is taken back and
 * the reason is thrown, so the form stays open with it and with what was written.
 */
export const saveConfigAtom = atom(
	null,
	async (get, set, change: (config: Config) => Config) => {
		const before = get(configAtom);
		const draftBefore = get(draftAtom);

		forms += 1;

		try {
			const saved = set(updateConfigAtom, change);
			const now = get(configAtom);

			await saved;

			if (!failure) return;
			// unless something else changed them meanwhile
			if (get(configAtom) === now) set(configAtom, before);
			if (get(draftAtom)) set(draftAtom, draftBefore);

			throw failure.error;
		} finally {
			forms -= 1;
		}
	},
);

/** The same for a form of the window of the settings: it waits there with the rest. */
export const saveDraftAtom = atom(
	null,
	(get, set, change: (config: Config) => Config): Promise<void> =>
		set(get(draftAtom) ? updateDraftAtom : saveConfigAtom, change),
);

/**
 * Writes what was changed and not applied, and the app follows it. When it cannot be
 * written, the reason is thrown and it stays to be applied.
 */
export const applyHeldAtom = atom(null, async (get, set) => {
	const draft = get(draftAtom);

	if (!draft) return;

	await set(saveConfigAtom, () => draft);
	await settle();
});
