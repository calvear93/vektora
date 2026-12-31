import { applyLocale } from '../format/locale.ts';
import {
	forgetHeldPreferences,
	keepHeldPreferences,
} from '../internal/preference.ts';
import { applyTheme } from './theme.store.ts';

/*
 * The look and the language can wait: while they are held, what the person chooses is told
 * by `useThemeDraft` and `useLocaleDraft`, and the page stays as it is until it is kept.
 */
export {
	heldPreferences,
	holdPreferences,
	readDraftPreference,
	readPreference,
	releasePreferences,
} from '../internal/preference.ts';

/**
 * Takes back what was chosen and not kept.
 *
 * @param keys - only these choices; all of them when it is not said
 */
export const dropPreferences = (keys?: readonly string[]) => {
	forgetHeldPreferences(keys);
	applyTheme();
	applyLocale();
};

/** Keeps what was chosen, and shows it. */
export const keepPreferences = () => {
	keepHeldPreferences();
	applyTheme();
	applyLocale();
};
