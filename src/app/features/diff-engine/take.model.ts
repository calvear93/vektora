import { type Diff, type Row } from './diff.model.ts';
import {
	cutLines,
	joinLines,
	type TakenLine,
	usualEnd,
} from './lines.model.ts';

/** Whether a row of a part that changed is one of those chosen. */
export type Picks = (row: Row, block: number) => boolean;

/**
 * A text with only some of its changes. The rest stays as it is, down to what parts its
 * lines; the lines that come from the other text take what is usual in it.
 *
 * @param diff - what changed from one text to the other
 * @param to - the text it is made from: `b` takes the chosen changes into the text
 *   before, `a` takes them back from the text after
 * @param isPicked - which changes are chosen
 *
 * @returns the text
 */
export const takeRows = (
	{ a, b, blocks }: Diff,
	to: 'a' | 'b',
	isPicked: Picks,
) => {
	const isForth = to === 'b';
	const [own, other] = isForth ? [a, b] : [b, a];
	const lines: TakenLine[] = [];
	let at = 0;

	for (const [index, block] of blocks.entries()) {
		const [from, until] = isForth
			? [block.fromA, block.toA]
			: [block.fromB, block.toB];

		for (; at < from; at++)
			lines.push({ end: own.ends[at], text: own.texts[at] });
		for (const row of block.rows) {
			const [mine, theirs] = isForth ? [row.a, row.b] : [row.b, row.a];

			if (!isPicked(row, index)) {
				if (mine !== undefined)
					lines.push({ end: own.ends[mine], text: own.texts[mine] });
			} else if (theirs !== undefined)
				lines.push({ end: undefined, text: other.texts[theirs] });
		}
		at = until;
	}
	for (; at < own.texts.length; at++)
		lines.push({ end: own.ends[at], text: own.texts[at] });

	return joinLines(lines, usualEnd(own) ?? usualEnd(other));
};

/**
 * What an editor gives back, with the line breaks the text had: an editor only knows of
 * one, and a file may have others, or both.
 *
 * @param edited - the text as the editor has it, parted by `\n`
 * @param before - the text it was given
 * @param diffOf - compares two texts
 *
 * @returns the text, its new lines parted as most of the others are
 */
export const keepEnds = (
	edited: string,
	before: string,
	diffOf: (before: string, after: string) => Diff,
) => {
	const own = cutLines(before);
	const usual = usualEnd(own) ?? '\n';

	if (!before.includes('\r')) return edited;
	if (own.ends.every((end) => !end || end === usual))
		return edited.replaceAll(/\r\n?|\n/gu, usual);

	return takeRows(diffOf(before, edited), 'b', () => true);
};
