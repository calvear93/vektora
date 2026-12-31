import { type SuggestConfig } from '../../ipc/ipc.model.ts';
import { suggestStyle } from './suggest.model.ts';
import styles from './Suggest.module.css';

/** What the settings say of how the lists look; the style of the app for what is not there. */
export type SuggestLook = Pick<SuggestConfig, 'color' | 'origin' | 'style'>;

/**
 * The classes of a list, by what the settings say.
 *
 * @param config - the settings of the lists
 *
 * @returns the classes
 */
export const suggestLook = (config: SuggestLook | undefined) => {
	const style = suggestStyle(config?.style);

	return [
		styles.look,
		style === 'jetbrains' ? undefined : styles[style],
		config?.color === false && styles.plain,
		config?.origin === false && styles.alone,
	]
		.filter(Boolean)
		.join(' ');
};
