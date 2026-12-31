import { ipc } from '../../../ipc/ipc.ts';
import { joinPath } from '../../files/files.model.ts';
import { readLocalVersions } from '../../history/local-versions.ts';
import { localSidesOf } from '../../history/timeline.model.ts';
import { type FileVersions } from '../git.model.ts';
import { type ShownDiff } from '../git.store.ts';

/*
 * The versions of the files that were just looked at, and of the ones beside them: to
 * go back to one, or on to the next, does not wait for git. What is of the folder is
 * shown and read again; a commit does not change.
 */

/** How many changes are kept, and the text of all of them at the most. */
const KEPT = 24;
const KEPT_LENGTH = 8_000_000;

/** How long a reading is good without asking again, in milliseconds. */
const FRESH = 1000;

interface Reading {
	at: number;
	/** What the repository was when it was asked for. */
	beat: string;
	running?: Promise<FileVersions>;
	versions?: FileVersions;
}

const readings = new Map<string, Reading>();

/** Whether a change is of the folder, and not of a commit. */
export const isOfFolder = ({ source }: Pick<ShownDiff, 'source'>) =>
	source === 'staged' || source === 'unstaged';

/** Whether one of its sides is the file as it is now: it is read again. */
export const isOfNow = (shown: Pick<ShownDiff, 'source'>) =>
	isOfFolder(shown) || localSidesOf(shown.source)?.to === null;

const read = (shown: ShownDiff) => {
	const local = localSidesOf(shown.source);

	return local
		? readLocalVersions(joinPath(shown.dir, shown.path), local)
		: ipc().git.versions(
				shown.dir,
				shown.path,
				shown.source,
				shown.originalPath ?? undefined,
			);
};

const keyOf = ({ dir, originalPath, path, source }: ShownDiff) =>
	JSON.stringify([dir, source, path, originalPath ?? null]);

const lengthOf = ({ versions }: Reading) =>
	versions ? versions.modified.length + versions.original.length : 0;

const trim = () => {
	let length = readings.values().reduce((sum, one) => sum + lengthOf(one), 0);

	for (const [key, one] of readings) {
		if (readings.size <= KEPT && length <= KEPT_LENGTH) return;
		// what is being read is waited for
		if (one.running) continue;

		length -= lengthOf(one);
		readings.delete(key);
	}
};

/** Whether two readings are of the same texts. */
export const isSame = (one: FileVersions | undefined, other: FileVersions) =>
	one?.modifiedId === other.modifiedId &&
	one.originalId === other.originalId &&
	one.modified === other.modified &&
	one.original === other.original &&
	one.whole === other.whole;

/**
 * What is known of a change, without asking git.
 *
 * @param shown - the change
 *
 * @returns its versions; nothing when it was not read, or was let go
 */
export const knownVersions = (shown: ShownDiff) =>
	readings.get(keyOf(shown))?.versions;

/**
 * Reads a change. All who ask at once wait for the same reading, and one that says what
 * the last one did gives the very same object.
 *
 * @param shown - the change
 * @param beat - what tells the state of the repository: a reading of another one is
 * not good any more
 *
 * @returns its versions
 */
export const readVersions = (
	shown: ShownDiff,
	beat: string,
): Promise<FileVersions> => {
	const key = keyOf(shown);
	const last = readings.get(key);
	const isGood = last !== undefined && last.beat === beat;

	if (last && isGood && last.running) return last.running;
	if (
		last?.versions &&
		(!isOfNow(shown) || (isGood && Date.now() - last.at < FRESH))
	) {
		readings.delete(key);
		readings.set(key, last);

		return Promise.resolve(last.versions);
	}

	const reading: Reading = { at: Date.now(), beat, versions: last?.versions };
	const run = async () => {
		try {
			const versions = await read(shown);

			if (!reading.versions || !isSame(reading.versions, versions))
				reading.versions = versions;

			return reading.versions;
		} catch (error) {
			if (readings.get(key) === reading) readings.delete(key);

			throw error;
		} finally {
			reading.running = undefined;
			trim();
		}
	};

	reading.running = run();
	readings.delete(key);
	readings.set(key, reading);

	return reading.running;
};

/** Forgets every change that was read. */
export const forgetVersions = () => readings.clear();
