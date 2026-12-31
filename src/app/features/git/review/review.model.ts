import { type Diff, type Row } from '../../diff-engine/diff.model.ts';
import { cutLines } from '../../diff-engine/lines.model.ts';
import { takeRows } from '../../diff-engine/take.model.ts';
import { type DiffNote } from '../../viewers/diff/diff.view.ts';
import {
	type DiffSource,
	type FileCounts,
	type FileVersions,
	type GitFileState,
	type GitStatus,
	type PartTarget,
	stagedFiles,
	unstagedFiles,
} from '../git.model.ts';

/** A file that can be gone to while changes are looked at. */
export interface ReviewFile {
	path: string;
	source: DiffSource;
	state: GitFileState;
	isConflict?: boolean;
	originalPath?: string | null;
}

/** Something a person wrote about some lines of a change. */
export interface ReviewNote extends DiffNote {
	/** The lines it is about, as they were. */
	code: string;
	dir: string;
	path: string;
}

/** What tells a file of a review from the others. */
export const fileKey = ({
	path,
	source,
}: Pick<ReviewFile, 'path' | 'source'>) => `${source}:${path}`;

/**
 * The files of a repository that can be reviewed: what clashes, what is not staged and
 * what is.
 *
 * @param status - the state of the repository
 *
 * @returns the files, in the order they are gone through
 */
export const reviewFiles = (status: GitStatus): ReviewFile[] => [
	...unstagedFiles(status)
		.filter(({ conflict }) => !conflict)
		.map(({ originalPath, path, unstaged }) => ({
			originalPath,
			path,
			source: 'unstaged',
			state: unstaged ?? 'modified',
		})),
	...stagedFiles(status).map(({ originalPath, path, staged }) => ({
		originalPath,
		path,
		source: 'staged',
		state: staged ?? 'modified',
	})),
];

/**
 * The file a number of places from one, stopping at the ends.
 *
 * @param files - the files
 * @param current - the one being looked at
 * @param step - how many places, back when it is negative
 *
 * @returns the file; nothing past the ends
 */
export const fileAt = (
	files: readonly ReviewFile[],
	current: Pick<ReviewFile, 'path' | 'source'>,
	step: number,
) => {
	const at = files.findIndex((file) => fileKey(file) === fileKey(current));

	// one that is not there any more left its place to the next
	return at === -1 ? files.at(0) : files[at + step];
};

/** The counts of each file, by what tells it from the others. */
export const countsByFile = (counts: readonly FileCounts[]) =>
	new Map(
		counts.map((count) => [
			fileKey({
				path: count.path,
				source: count.staged ? 'staged' : 'unstaged',
			}),
			count,
		]),
	);

/** Rows of a change, by the part they are in. */
export type ChosenRows = ReadonlyMap<number, ReadonlySet<Row>>;

/** What is done with some of a change. */
export type PartAction = 'discard' | 'stage' | 'unstage';

/** What to write for some of a change to be taken or left. */
export type PartPlan =
	| {
			expected: string | null;
			kind: 'part';
			target: PartTarget;
			text: string;
	  }
	| { kind: 'whole' };

/**
 * Works out what a file, or what is staged of it, says once some of its changes are
 * taken or left.
 *
 * @param action - what is done
 * @param versions - the two texts, as they were given
 * @param modified - the text after, as the person has it now
 * @param diff - what differs between them, as it is shown
 * @param chosen - the rows
 *
 * @returns what to write; the whole file, when it comes or goes with them
 */
export const planPart = (
	action: PartAction,
	versions: Pick<FileVersions, 'modifiedId' | 'original' | 'originalId'>,
	modified: string,
	diff: Diff,
	chosen: ChosenRows,
): PartPlan => {
	const isAll = diff.blocks.every(
		({ isQuiet, rows }, index) =>
			!isQuiet && chosen.get(index)?.size === rows.length,
	);

	if (isAll && (versions.originalId === null || versions.modifiedId === null))
		return { kind: 'whole' };

	const isForth = action === 'stage';
	// the lines are the ones on show; what parts them, that of each text
	const text = takeRows(
		{ ...diff, a: cutLines(versions.original), b: cutLines(modified) },
		isForth ? 'b' : 'a',
		(row, block) => chosen.get(block)?.has(row) ?? false,
	);

	return {
		expected: isForth ? versions.originalId : versions.modifiedId,
		kind: 'part',
		target: action === 'discard' ? 'file' : 'index',
		text,
	};
};

/** All the rows of a part. */
export const wholeBlock = (diff: Diff, index: number): ChosenRows =>
	new Map([[index, new Set(diff.blocks[index]?.rows)]]);

/** The line a note is told by, as a person counts them. */
const linesOf = ({ from, to }: ReviewNote) =>
	from === to ? String(from + 1) : `${from + 1}-${to + 1}`;

/** The most lines of code that go with a note: the agent has the file. */
const QUOTED = 8;

/**
 * What is written to an agent about a change: each note with where it is and the lines
 * it is about.
 *
 * @param notes - the notes
 * @param texts - how it starts, and how a side is said
 * @param texts.intro - the first line
 * @param texts.removed - said of a line that is not there any more
 *
 * @returns the text
 */
export const notesText = (
	notes: readonly ReviewNote[],
	texts: { intro: string; removed: string },
) =>
	[
		texts.intro,
		...notes
			.toSorted(
				(one, other) =>
					one.path.localeCompare(other.path) || one.from - other.from,
			)
			.map((note) => {
				const code = note.code.split('\n');
				const quoted = code
					.slice(0, QUOTED)
					.map((line) => `> ${line}`)
					.concat(code.length > QUOTED ? ['> …'] : []);
				const side = note.side === 'a' ? ` (${texts.removed})` : '';

				return [
					`${note.path}:${linesOf(note)}${side}`,
					...quoted,
					note.text,
				].join('\n');
			}),
	].join('\n\n');

/** How many lines tall a note is drawn, for how much it says. */
export const noteLines = (text: string) =>
	Math.min(
		5,
		1 +
			text
				.split('\n')
				.reduce(
					(sum, line) => sum + Math.ceil((line.length + 1) / 90),
					0,
				),
	);
