import { ipc } from '../../ipc/ipc.ts';
import { type GitStatus } from './git.model.ts';

/** How many folders are remembered. */
const KEPT = 40;

interface Read {
	/** When it began, in milliseconds. */
	at: number;
	/** The last one that ended; `undefined` before the first. */
	known?: GitStatus | null;
	/** The one that is being read. */
	running?: Promise<GitStatus | null>;
}

const reads = new Map<string, Read>();

/** Whether two statuses say the same. */
const isSame = (one: GitStatus | null, other: GitStatus | null) =>
	JSON.stringify(one) === JSON.stringify(other);

/**
 * The changes of the repository of a folder. All who ask at once wait for the same
 * reading, and one that says what the last one did gives the very same object, so that
 * nothing is drawn again for it.
 *
 * @param dir - the folder
 * @param options - reading options
 * @param options.isFresh - whether git was just told something: a reading that began
 * before does not count
 * @param options.maxAge - how old the last reading may be to be good enough, in
 * milliseconds
 *
 * @returns the status; `null` when the folder is in no repository
 */
export const readGitStatus = (
	dir: string,
	{
		isFresh = false,
		maxAge = 0,
	}: { isFresh?: boolean; maxAge?: number } = {},
): Promise<GitStatus | null> => {
	const now = Date.now();
	const last = reads.get(dir);

	if (last?.running && !isFresh) return last.running;
	if (last?.known !== undefined && !isFresh && now - last.at < maxAge)
		return Promise.resolve(last.known);

	const read: Read = { at: now, known: last?.known };

	read.running = ipc()
		.git.status(dir)
		.then((status) => {
			if (read.known === undefined || !isSame(read.known, status))
				read.known = status;

			return read.known;
		})
		.finally(() => {
			read.running = undefined;
		});

	// the last one asked for is the first to stay
	reads.delete(dir);
	reads.set(dir, read);
	if (reads.size > KEPT) reads.delete([...reads.keys()][0]);

	return read.running;
};

/** Forgets every status that was read. */
export const forgetGitStatus = () => reads.clear();
