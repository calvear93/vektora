/*
 * What the settings say of the lists now, for what lives outside React: an editor is made
 * once, and is told what changes after.
 */
import { type SuggestConfig } from '../../ipc/ipc.model.ts';
import { type AppTexts } from '../../i18n/en.ts';

type Texts = AppTexts['suggest'];

let config: SuggestConfig | undefined;
let texts: Texts | undefined;

/**
 * Tells what the settings say of the lists, and the language they are in.
 *
 * @param next - the settings
 * @param words - the texts
 */
export const tellSuggest = (next: SuggestConfig | undefined, words: Texts) => {
	config = next;
	texts = words;
	// the foot of the list of an editor is drawn by its style
	document.documentElement.style.setProperty(
		'--app-suggest-keys',
		JSON.stringify(words.keys),
	);
};

/** What the settings say of the lists now. */
export const suggestNow = () => ({ config, texts });
