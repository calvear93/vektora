import { diffText } from './diff.model.ts';

/** A piece of a text that is another now, by its characters. */
export interface TextChange {
	from: number;
	insert: string;
	to: number;
}

/** Where each line of a text starts, and one past its end. */
const startsOf = (lines: readonly string[]) => {
	const starts = [0];

	for (const line of lines) starts.push(starts.at(-1)! + line.length + 1);

	return starts;
};

/**
 * What to change of a text for it to be another: with only that, an editor keeps the
 * cursor and what it can undo.
 *
 * @param before - the text, its lines parted by `\n`
 * @param after - what it should be, parted the same
 *
 * @returns the changes, in order, in the places of the text before
 */
export const changesBetween = (before: string, after: string): TextChange[] => {
	if (before === after) return [];

	const { a, b, blocks } = diffText(before, after);
	const [startsA, startsB] = [startsOf(a.texts), startsOf(b.texts)];

	return blocks.map(({ fromA, fromB, toA, toB }) => {
		const isLast = toA === a.texts.length;
		// the last line has no break after it: the one before it goes with the change
		const back = isLast && fromA > 0 ? 1 : 0;
		let from = startsA[fromA] - back;
		let to = isLast ? before.length : startsA[toA];
		let start = startsB[fromB] - back;
		let end = isLast ? after.length : startsB[toB];

		while (from < to && start < end && before[from] === after[start]) {
			from++;
			start++;
		}
		while (from < to && start < end && before[to - 1] === after[end - 1]) {
			to--;
			end--;
		}

		return { from, insert: after.slice(start, end), to };
	});
};
