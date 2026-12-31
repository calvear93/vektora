import { diffText } from '../../diff-engine/diff.model.ts';
import { type BlamePart } from '../../git/git.model.ts';
import { isTooLong } from './change-gutter.model.ts';

/** Who wrote a text, and the text it was told of: the one on the disk, or of a commit. */
export interface TextBlame {
	parts: readonly BlamePart[];
	text: string;
}

const unbroken = (text: string) => text.replaceAll(/\r\n?/gu, '\n');

const linesIn = (text: string) => {
	const count = text.split('\n').length;

	// the break after the last line starts no other
	return text.endsWith('\n') ? count - 1 : count;
};

/**
 * Who wrote each line of a text as it is now, being told of what it was. A line that was
 * written since is of nobody yet: it is never put down to who wrote the one that was there.
 *
 * @param blame - who wrote it, and the text that is told of
 * @param now - the text as it is, whose lines end in `\n`
 *
 * @returns the part each line is of, from the first, and nothing for one that is new;
 *   `null` when it cannot be told: what git read is another text, or it is too long to be
 *   compared
 */
export const ownersOf = (
	{ parts, text }: TextBlame,
	now: string,
): Array<BlamePart | undefined> | null => {
	const told = unbroken(text);
	const owners: Array<BlamePart | undefined> = [];

	for (const part of parts)
		for (let at = 0; at < part.count; at += 1)
			owners[part.line - 1 + at] = part.hash ? part : undefined;

	// the file was written between being read and being asked about
	if (owners.length !== (told === '' ? 0 : linesIn(told))) return null;
	if (told === now) return owners;
	if (isTooLong(told, now)) return null;

	const placed: Array<BlamePart | undefined> = [];
	let from = 0;

	for (const { fromA, fromB, toA, toB } of diffText(told, now).blocks) {
		placed.push(...owners.slice(from, fromA));
		for (let line = fromB; line < toB; line += 1) placed.push(undefined);
		from = toA;
	}
	placed.push(...owners.slice(from));

	return placed;
};

/**
 * How recent a part is among the others of its file.
 *
 * @param parts - all of them
 *
 * @returns from 0, the oldest, to 1; all are 1 when they are of the same time
 */
export const freshness = (parts: readonly BlamePart[]) => {
	const times = parts.flatMap(({ hash, time }) => (hash ? [time] : []));
	const oldest = times.reduce((one, time) => Math.min(one, time), Infinity);
	const newest = times.reduce((one, time) => Math.max(one, time), -Infinity);

	return ({ time }: BlamePart) =>
		newest > oldest ? (time - oldest) / (newest - oldest) : 1;
};

/**
 * The letters a person is told by: of their first name and of their last one.
 *
 * @param name - the name git has
 *
 * @returns one or two letters
 */
export const initialsOf = (name: string) => {
	const words = name.split(/[\s\-._]+/u).filter(Boolean);
	const [first = '?'] = words;
	const last = words.length > 1 ? words.at(-1)! : '';

	return `${[...first][0] ?? ''}${[...last][0] ?? ''}`.toUpperCase();
};

/**
 * The hue a person is drawn in: always the same for a name.
 *
 * @param name - the name
 *
 * @returns degrees of the wheel
 */
export const hueOf = (name: string) => {
	let hash = 7;

	for (const letter of name)
		hash = (hash * 31 + letter.codePointAt(0)!) % 100_003;

	// a few that are told from each other, not one next to another
	return (hash % 12) * 30;
};
