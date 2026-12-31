import { ipc } from '../../ipc/ipc.ts';
import { countLines, diffText } from '../diff-engine/diff.model.ts';
import { type FileVersions } from '../git/git.model.ts';
import { type LocalSides } from './timeline.model.ts';

/**
 * What a file says now.
 *
 * @param path - the file
 *
 * @returns its text; empty when it is gone
 */
export const textNow = (path: string) =>
	ipc()
		.files.read(path)
		.then(
			(file) => file.text,
			() => '',
		);

const textOf = (path: string, id: string | null) =>
	id === null ? Promise.resolve('') : ipc().history.text(path, id);

/**
 * Both sides of a comparison of kept versions, as the pane of changes draws them.
 *
 * @param path - the file
 * @param sides - what is compared
 *
 * @returns its two texts
 */
export const readLocalVersions = async (
	path: string,
	{ from, to }: LocalSides,
): Promise<FileVersions> => {
	const [original, modified] = await Promise.all([
		textOf(path, from),
		to === null ? textNow(path) : textOf(path, to),
	]);

	return {
		binary: false,
		modified,
		modifiedId: to ?? 'now',
		original,
		originalId: from,
		truncated: false,
		whole: null,
	};
};

/** The lines a version gained and lost. */
export interface LineCounts {
	added: number;
	removed: number;
}

/** A version does not change: what it did is counted once. */
const counted = new Map<string, LineCounts>();
const COUNTED_MAX = 500;

/**
 * How many lines changed between two versions that are kept.
 *
 * @param path - the file
 * @param sides - what is compared
 *
 * @returns the counts
 */
export const countLocal = async (path: string, sides: LocalSides) => {
	const key = `${path}|${sides.from}|${sides.to}`;
	const known = counted.get(key);

	if (known) return known;

	const { modified, original } = await readLocalVersions(path, sides);
	const { added, removed } = countLines(diffText(original, modified));

	// the file as it is now does change
	if (sides.to !== null) {
		if (counted.size >= COUNTED_MAX) counted.clear();
		counted.set(key, { added, removed });
	}

	return { added, removed };
};
