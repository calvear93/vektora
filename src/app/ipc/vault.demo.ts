import { AppError } from './app-error.ts';
import { type VaultBridge, type VaultState } from './ipc.model.ts';

/** The fewest letters the words that seal the secrets have, as the core has it. */
const SHORTEST_WORDS = 12;

/**
 * The folder of the settings, in the preview: nothing is written anywhere. What is sealed
 * opens with the words it was sealed with, and with no others.
 *
 * @param count - how many secrets there are to seal
 *
 * @returns the bridge
 */
export const createDemoVault = (count: () => number): VaultBridge => {
	let state: VaultState = {
		base: '~/.config/vektora',
		folder: '',
		hasSealed: false,
		isMissing: false,
		next: '',
	};
	let sealed: { count: number; words: string } | null = null;

	return {
		choose: (folder) => {
			if (!/^(?:[a-z]:[/\\]|\/|~[/\\])/iu.test(folder))
				return Promise.reject(
					new AppError('home.not_folder', 'it is not a folder', {
						name: folder,
					}),
				);

			state = { ...state, hasSealed: sealed !== null, next: folder };

			return Promise.resolve({
				copied: ['config.json', 'secrets.json', 'themes'],
				hadSettings: false,
			});
		},
		gitInit: () => Promise.resolve(),
		gitRemote: () => Promise.resolve(),
		leave: () => {
			state = { ...state, hasSealed: false, next: '' };

			return Promise.resolve();
		},
		restart: () => Promise.resolve(),
		seal: (words) => {
			if (words.length < SHORTEST_WORDS)
				return Promise.reject(
					new AppError('home.words_short', 'the words are short', {
						least: String(SHORTEST_WORDS),
					}),
				);

			sealed = { count: count(), words };
			state = { ...state, hasSealed: true };

			return Promise.resolve(sealed.count);
		},
		state: () => Promise.resolve(state),
		unseal: (words) =>
			sealed?.words === words
				? Promise.resolve(sealed.count)
				: Promise.reject(
						new AppError('home.words', 'those are not the words'),
					),
	};
};
