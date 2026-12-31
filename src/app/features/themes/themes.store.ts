import { getThemeSnapshot, setPureBlack, setTheme } from '#libs/ui-core';
import { atom } from 'jotai';
import { ipc } from '../../ipc/ipc.ts';
import { type Config } from '../../ipc/ipc.model.ts';
import {
	configAtom,
	draftConfigAtom,
	updateConfigAtom,
	updateDraftAtom,
} from '../../store/config.store.ts';
import { BUILTIN_THEMES } from './builtin.ts';
import { type AppTheme, idFrom, type ThemeType } from './theme.model.ts';
import { importTheme } from './theme-import.model.ts';

/** The pure black of the kit, which is chosen as one more theme. */
export const OLED = 'oled';

/** The app's own colours, light or dark. */
export const OWN = '';

/** The themes of the person, as their folder has them. */
const personalAtom = atom<readonly AppTheme[]>([]);

/** Whether the folder was read: until then no theme of it is missing. */
export const themesReadAtom = atom(false);

/** The files of the folder that are not themes, by their name. */
export const badThemesAtom = atom<readonly string[]>([]);

/** The themes of the person: they can be changed and deleted. */
export const personalThemesAtom = atom((get) => get(personalAtom));

/** Every theme there is; one of the person goes over the one of the app it is named as. */
export const themesAtom = atom<readonly AppTheme[]>((get) => {
	const personal = get(personalAtom);
	const taken = new Set(personal.map(({ id }) => id));

	return [...BUILTIN_THEMES.filter(({ id }) => !taken.has(id)), ...personal];
});

/** The theme being edited: it is seen on the app while it is. */
export const editedThemeAtom = atom<AppTheme | null>(null);

/** What a theme is chosen as: its id, `OLED` or `OWN`, and for which half of the day. */
export interface ThemeChoice {
	id: string;
	type: ThemeType;
}

/** What a theme is tried on as, while a list of them is walked. */
export const triedThemeAtom = atom<null | ThemeChoice>(null);

// each a text of its own: saving any other setting gives the same two, and nothing that
// follows the themes (the sheet of the page among them) is made again
const chosenDarkAtom = atom((get) => get(configAtom)?.window.themeDark ?? OWN);
const chosenLightAtom = atom(
	(get) => get(configAtom)?.window.themeLight ?? OWN,
);

/** The ids of the themes chosen for the light and for the dark. */
export const chosenThemesAtom = atom((get) => {
	const dark = get(chosenDarkAtom);
	const light = get(chosenLightAtom);

	return { dark, light };
});

/** The themes in use; the ones of the app itself are not there. */
export const wornThemesAtom = atom((get) => {
	const themes = get(themesAtom);
	const chosen = get(chosenThemesAtom);

	return (['light', 'dark'] as const).flatMap((type) => {
		const theme = themes.find(
			(one) => one.id === chosen[type] && one.type === type,
		);

		return theme ? [theme] : [];
	});
});

/** Reads the themes of the person anew. */
export const loadThemesAtom = atom(null, async (get, set) => {
	const files = await ipc()
		.themesList()
		.catch(() => []);
	const read = files.map(({ id, source }) => ({
		id,
		// a theme of an editor dropped in the folder is as good as one of the app
		theme: source === null ? undefined : importTheme(source, id, () => id),
	}));

	const personal = read.flatMap(({ theme }) => (theme ? [theme] : []));
	const bad = read.flatMap(({ id, theme }) => (theme ? [] : [id]));
	const isSame = (one: unknown, other: unknown) =>
		JSON.stringify(one) === JSON.stringify(other);

	// read again and again (a save, another window): what says the same is left as it
	// is, so nothing is painted again and one that cannot be read is told once
	if (!isSame(get(personalAtom), personal)) set(personalAtom, personal);
	if (!isSame(get(badThemesAtom), bad)) set(badThemesAtom, bad);

	set(themesReadAtom, true);
});

const withTheme =
	({ id, type }: ThemeChoice) =>
	(current: Config): Config => ({
		...current,
		window: {
			...current.window,
			[type === 'dark' ? 'themeDark' : 'themeLight']:
				id === OLED ? OWN : id,
		},
	});

/**
 * Chooses a theme for the light or for the dark. The pure black is of the kit: it is
 * on only while its own theme is the one chosen. With the settings open it waits there
 * to be applied, as the rest.
 */
export const chooseThemeAtom = atom(
	null,
	async (_get, set, choice: ThemeChoice) => {
		if (choice.type === 'dark') setPureBlack(choice.id === OLED);

		await set(updateDraftAtom, withTheme(choice));
	},
);

/** The same, worn at once whatever waits in the settings. */
export const wearThemeAtom = atom(
	null,
	async (_get, set, choice: ThemeChoice) => {
		if (choice.type === 'dark') setPureBlack(choice.id === OLED);

		await set(updateConfigAtom, withTheme(choice));
	},
);

/** The ids of the themes as the settings show them: chosen, applied or not. */
export const draftThemesAtom = atom((get) => {
	const window = get(draftConfigAtom)?.window;

	return {
		dark: window?.themeDark ?? OWN,
		light: window?.themeLight ?? OWN,
	};
});

/**
 * Chooses a theme to be seen now: when the app is in the other half of the day, it
 * goes to the one of the theme.
 */
export const changeThemeAtom = atom(
	null,
	async (_get, set, choice: ThemeChoice) => {
		if (getThemeSnapshot().resolvedTheme !== choice.type)
			setTheme(choice.type);

		await set(wearThemeAtom, choice);
	},
);

/** Keeps a theme of the person, and chooses it. */
export const saveThemeAtom = atom(null, async (_get, set, theme: AppTheme) => {
	await ipc().themeSave(theme);
	await set(loadThemesAtom);
	await set(chooseThemeAtom, { id: theme.id, type: theme.type });
});

/** Sends a theme of the person to the bin; the app goes back to its own colours. */
export const removeThemeAtom = atom(
	null,
	async (get, set, { id, type }: AppTheme) => {
		await ipc().themeRemove(id);
		await set(loadThemesAtom);

		// a theme of the app it was named as is there again
		if (
			get(draftThemesAtom)[type] === id &&
			!get(themesAtom).some((theme) => theme.id === id)
		)
			await set(chooseThemeAtom, { id: OWN, type });
	},
);

/**
 * Takes a theme from a file the person chose, keeps it and chooses it.
 *
 * @returns the theme; nothing when the file is not one
 */
export const importThemeAtom = atom(
	null,
	async (get, set, { name, source }: { name: string; source: string }) => {
		const taken = get(themesAtom).map(({ id }) => id);
		const theme = importTheme(source, name, (of) => idFrom(of, taken));

		if (theme) await set(saveThemeAtom, theme);

		return theme;
	},
);
