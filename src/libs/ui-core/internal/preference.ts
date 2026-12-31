/*
 * What a person chose for this browser (a theme, a language), kept in `localStorage`. The
 * choices of this page too: with a blocked storage they hold until the page is left.
 */

const memory = new Map<string, string | null>();

/** The choices made and not applied; nothing while they are kept as they are made. */
let draft: Map<string, string | null> | null = null;

/**
 * A choice that was remembered: what the page follows.
 *
 * @param key - the storage key of the choice
 *
 * @returns the choice, or null when none was made
 */
export const readPreference = (key: string): string | null => {
	if (memory.has(key)) return memory.get(key) ?? null;

	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
};

/**
 * A choice as the settings show it: the one made and not applied, or the remembered one.
 *
 * @param key - the storage key of the choice
 *
 * @returns the choice, or null when none was made
 */
export const readDraftPreference = (key: string): string | null =>
	draft?.has(key) ? (draft.get(key) ?? null) : readPreference(key);

/**
 * Remembers a choice, or forgets it. While the choices are held, it waits.
 *
 * @param key - the storage key of the choice
 * @param value - the choice; null to forget it
 * @param isNow - whether it does not wait, held or not
 */
export const writePreference = (
	key: string,
	value: string | null,
	isNow = false,
) => {
	if (draft && !isNow) {
		draft.set(key, value);

		return;
	}

	memory.set(key, value);

	try {
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, value);
	} catch {
		// storage blocked: the choice holds in memory until the page is left
	}
};

/** Has the choices wait, from now on: the page does not follow them. */
export const holdPreferences = () => {
	draft ??= new Map();
};

/**
 * The choices that wait.
 *
 * @returns their storage keys
 */
export const heldPreferences = (): string[] =>
	[...(draft ?? [])]
		.filter(([key, value]) => readPreference(key) !== value)
		.map(([key]) => key);

/**
 * Takes back the choices that wait.
 *
 * @param keys - only these; all of them when it is not said
 */
export const forgetHeldPreferences = (keys?: readonly string[]) => {
	if (keys) for (const key of keys) draft?.delete(key);
	else draft?.clear();
};

/** Remembers the choices again as they are made; the ones that wait are lost. */
export const releasePreferences = () => {
	draft = null;
};

/** Remembers the choices that wait; what is chosen next waits again. */
export const keepHeldPreferences = () => {
	const kept = heldPreferences().map(
		(key) => [key, readDraftPreference(key)] as const,
	);

	if (!draft) return;

	releasePreferences();
	for (const [key, value] of kept) writePreference(key, value);
	holdPreferences();
};
