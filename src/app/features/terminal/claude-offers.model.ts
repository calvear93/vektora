import { tokenAt } from '../agents/composer/composer.model.ts';
import { type FieldCell, readField } from './claude-field.model.ts';

/*
 * What Claude Code offers over its box while a file or a command is being named, read
 * from the screen. It looks for them and writes the chosen one itself: here they are only
 * told apart from the rest, to be shown better.
 */

/** One of the things Claude offers. */
export interface ClaudeOffer {
	/** Its name as Claude writes it: a long one may be cut in the middle. */
	name: string;
	/** What it does, for a command. */
	hint: string;
	isCurrent: boolean;
	kind: 'command' | 'file' | 'folder' | 'other';
}

export interface ClaudeOffers {
	/** The column where what is being named starts. */
	column: number;
	/** What is written of its name, without its mark. */
	named: string;
	offers: ClaudeOffer[];
	/** The row of the first one, and of the one after the last. */
	from: number;
	to: number;
}

/** With room to spare, Claude moves its list some columns in. */
const COMMAND = /^ {0,4}(?<mark>[ ❯]) (?<name>\/\S+)(?:\s{2,}(?<hint>\S.*))?$/u;
const NAMED = /^ {0,4}(?<mark>[ ❯]) (?<icon>[*+◇]) (?<name>\S.*)$/u;
/** What a command does goes on in the rows under it, where it began. */
const GOES_ON = /^\s{6,}(?<hint>\S.*)$/u;

const textOf = (cells: readonly FieldCell[] = []) =>
	cells
		.map(({ text }) => text)
		.join('')
		.trimEnd();

const commandsIn = (rows: readonly string[]) => {
	let from = rows.length;
	const offers: ClaudeOffer[] = [];
	let rest: string[] = [];

	for (let at = rows.length - 1; at >= 0; at -= 1) {
		const more = GOES_ON.exec(rows[at])?.groups;

		if (more) {
			rest.unshift(more.hint);
			continue;
		}

		const found = COMMAND.exec(rows[at])?.groups;

		if (!found) break;

		offers.unshift({
			hint: [found.hint ?? '', ...rest].filter(Boolean).join(' '),
			isCurrent: found.mark !== ' ',
			kind: 'command',
			name: found.name,
		});
		rest = [];
		from = at;
	}

	return { from, offers };
};

const filesIn = (rows: readonly string[]) => {
	let from = rows.length;
	const offers: ClaudeOffer[] = [];

	for (let at = rows.length - 1; at >= 0; at -= 1) {
		const found = NAMED.exec(rows[at])?.groups;

		if (!found) break;

		const { icon, mark, name } = found;

		offers.unshift({
			hint: '',
			isCurrent: mark !== ' ',
			kind:
				icon === '+'
					? /[/\\]$/u.test(name)
						? 'folder'
						: 'file'
					: 'other',
			name,
		});
		from = at;
	}

	return { from, offers };
};

/**
 * Reads what Claude Code offers over its box.
 *
 * @param screen - the rows on show, where the cursor is and how many columns there are
 *
 * @returns what it offers; nothing when nothing is being named, or none is known
 */
export const offersOn = (
	screen: Parameters<typeof readField>[0],
): ClaudeOffers | undefined => {
	const field = readField(screen);

	if (!field || field.isCut) return undefined;

	const before = field.stops.slice(0, field.cursor);
	const token = tokenAt(
		before.map(({ text }) => text).join(''),
		Number.MAX_SAFE_INTEGER,
	);

	if (!token) return undefined;

	let length = 0;
	const start = before.find(({ text }) => {
		length += text.length;

		return length > token.start;
	});
	const to = field.top - 1;
	const rows = screen.rows.slice(0, to).map(textOf);
	const { from, offers } =
		token.kind === 'command' ? commandsIn(rows) : filesIn(rows);

	// more than one at a time would not be of its list
	if (
		!start ||
		offers.length === 0 ||
		offers.filter(({ isCurrent }) => isCurrent).length > 1
	)
		return undefined;

	return { column: start.x, from, named: token.query, offers, to };
};

/**
 * Whether two offers are the same one, chosen or not.
 *
 * @param one - an offer
 * @param other - another
 *
 * @returns whether they are
 */
export const isSameOffer = (one: ClaudeOffer, other: ClaudeOffer) =>
	one.kind === other.kind && one.name === other.name;

/**
 * Whether two readings of the screen say the same.
 *
 * @param one - a reading
 * @param other - another
 *
 * @returns whether they do
 */
export const isSameOffers = (
	one: ClaudeOffers | undefined,
	other: ClaudeOffers | undefined,
) => one === other || JSON.stringify(one) === JSON.stringify(other);
