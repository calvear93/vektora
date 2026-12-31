import { type SpellingBridge, type SpellingWords } from './ipc.model.ts';

/** A few words that are wrong, and what they meant: there are no dictionaries here. */
const WRONG: Readonly<Record<string, readonly string[]>> = {
	atencion: ['atención'],
	camion: ['camión', 'camino'],
	ospital: ['hospital'],
	paziente: ['paciente', 'pariente'],
	recieve: ['receive', 'relieve'],
	zurdito: [],
};

/**
 * The spelling of the demo.
 *
 * @returns its bridge
 */
export const createDemoSpelling = (): SpellingBridge => {
	let own: readonly string[] = [];
	let project: readonly string[] = [];
	const words = (path: string | null): SpellingWords => ({
		folder: path ? 'C:/work/demo' : '',
		others: [],
		own,
		project: path ? project : [],
	});
	const put = (
		list: readonly string[],
		{ isKept, word }: { isKept: boolean; word: string },
	) => {
		const rest = list.filter((one) => one !== word);

		return isKept ? [...rest, word] : rest;
	};

	return {
		check: (asked) =>
			Promise.resolve(
				asked.filter((word) => word.toLowerCase() in WRONG),
			),
		keep: (asked) => {
			if (asked.isProject) project = put(project, asked);
			else own = put(own, asked);

			return Promise.resolve(words(asked.path));
		},
		suggest: (word) =>
			Promise.resolve([...(WRONG[word.toLowerCase()] ?? [])]),
		words: (path) => Promise.resolve(words(path)),
	};
};
