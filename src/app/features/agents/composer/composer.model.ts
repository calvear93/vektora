/** What a message to an agent is made of, and what is offered while it is written. */
import { mentionOf } from '../agents.model.ts';

/** A message that is being written. */
export interface Draft {
	/** The files that go with it, by their whole paths. */
	files: string[];
	text: string;
}

export const EMPTY_DRAFT: Draft = { files: [], text: '' };

/** The most files that go with a message. */
export const FILES_MAX = 50;

/** What is being named where the person writes. */
export interface Token {
	kind: 'command' | 'file';
	/** What is written of it, without its mark. */
	query: string;
	/** Where its mark is. */
	start: number;
}

/**
 * What the person is naming: a file after an at sign, or a command after the slash that
 * starts the message.
 *
 * @param text - the message
 * @param caret - where the person writes
 *
 * @returns what it is; nothing when they write anything else
 */
export const tokenAt = (text: string, caret: number): Token | undefined => {
	const before = text.slice(0, caret);
	const command = /^\/(?<query>[^\s/]*)$/u.exec(before)?.groups;

	if (command) return { kind: 'command', query: command.query, start: 0 };

	const start = before.search(/(?<=^|[\s([])@[^\s"@]*$/u);

	return start === -1
		? undefined
		: { kind: 'file', query: before.slice(start + 1), start };
};

/**
 * Writes what was chosen in the place of what was being named.
 *
 * @param text - the message
 * @param token - what was being named
 * @param chosen - what goes there
 *
 * @returns the message, and where the person goes on
 */
export const withToken = (text: string, token: Token, chosen: string) => {
	const end = token.start + 1 + token.query.length;
	// a space that is there already is not written twice
	const rest = chosen.endsWith(' ')
		? text.slice(end).replace(/^ /u, '')
		: text.slice(end);

	return {
		caret: token.start + chosen.length,
		text: text.slice(0, token.start) + chosen + rest,
	};
};

/**
 * Adds files to a message; the ones it has already are not added twice.
 *
 * @param draft - the message
 * @param paths - the whole paths of the files
 *
 * @returns the message with them
 */
export const withFiles = (draft: Draft, paths: readonly string[]): Draft => ({
	...draft,
	files: [...new Set([...draft.files, ...paths])].slice(0, FILES_MAX),
});

/**
 * The message as the agent reads it: its files named first, and then what was written.
 *
 * @param draft - the message
 * @param folder - the folder the agent works in
 *
 * @returns the text; empty when there is nothing to send
 */
export const messageOf = ({ files, text }: Draft, folder?: string) => {
	const named = files.map((path) => mentionOf(path, folder)).join('');
	const said = text.trim();
	const whole = `${named}${said}`;

	// a tool goes on offering files after a name: the key that sends would choose one
	return /(?:^|\s)@\S+$/u.test(whole) ? `${whole} ` : whole;
};

/** Whether all the letters are in a text, in their order. */
const isScattered = (letters: string, text: string) => {
	let at = 0;

	for (const letter of letters) {
		at = text.indexOf(letter, at) + 1;
		if (at === 0) return false;
	}

	return true;
};

/**
 * The names that go with what is written, the ones that say it best first.
 *
 * @param items - what is offered
 * @param query - what is written
 * @param nameOf - the whole name of one, its folders included
 * @param most - how many are given
 *
 * @returns the best ones
 */
export const bestOf = <Item>(
	items: readonly Item[],
	query: string,
	nameOf: (item: Item) => string,
	most: number,
): Item[] => {
	const wanted = query.toLowerCase();
	const rank = (item: Item) => {
		const name = nameOf(item).toLowerCase();
		const last = name.slice(name.lastIndexOf('/') + 1);

		if (last.startsWith(wanted)) return 0;
		if (name.startsWith(wanted)) return 1;
		if (last.includes(wanted)) return 2;
		if (name.includes(wanted)) return 3;

		return isScattered(wanted, name) ? 4 : undefined;
	};

	return items
		.flatMap((item, place) => {
			const at = rank(item);

			return at === undefined
				? []
				: [{ at, item, length: nameOf(item).length, place }];
		})
		.sort(
			(one, other) =>
				one.at - other.at ||
				// a short name is nearer to what was written
				(wanted ? one.length - other.length : 0) ||
				one.place - other.place,
		)
		.slice(0, most)
		.map(({ item }) => item);
};

/**
 * The folders some files are in, each once, with the slash that ends them.
 *
 * @param paths - the files, from a folder
 *
 * @returns the folders
 */
export const foldersOf = (paths: readonly string[]) => {
	const folders = new Set<string>();

	for (const path of paths)
		for (
			let at = path.indexOf('/');
			at !== -1;
			at = path.indexOf('/', at + 1)
		)
			folders.add(path.slice(0, at + 1));

	return [...folders];
};
