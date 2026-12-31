import { useAtomValue } from 'jotai';
import { useEffect, useState } from 'react';
import { ipc } from '../../ipc/ipc.ts';
import { tidyPath } from '../files/files.model.ts';
import { type FileBlame } from './git.model.ts';
import { gitViewAtom } from './git.store.ts';

/** How many answers are kept: past it, the one asked for longest ago is forgotten. */
const KEPT = 12;

const kept = new Map<string, Promise<FileBlame | null>>();

const ask = (name: string, read: () => Promise<FileBlame | null>) => {
	const known = kept.get(name);

	if (known) return known;

	const asked = read();

	kept.set(name, asked);
	for (const oldest of kept.keys()) {
		if (kept.size <= KEPT) break;

		kept.delete(oldest);
	}

	return asked;
};

/** A commit a file is looked at in, and what it was called there. */
export interface FilePoint {
	hash: string;
	path: string;
}

export interface UseBlameOptions {
	/** Whether it is wanted: nothing is asked while it is not. */
	isOn: boolean;
	/** The file, whole. */
	path: string;
	/** What tells the text on the disk from any other it had. */
	version: string;
	/** The commit it is looked at in; as it is on the disk without one. */
	at?: FilePoint;
}

/**
 * Who wrote each line of a file. It is asked for again when the file is saved or a commit is
 * made, and an answer that is late for another file is let go.
 *
 * @param options - the file
 *
 * @returns what git says; `null` while it is not known, or for a file it has nothing of
 */
export const useBlame = ({ at, isOn, path, version }: UseBlameOptions) => {
	const status = useAtomValue(gitViewAtom)?.status;
	const isInside =
		status &&
		tidyPath(path)
			.toLowerCase()
			.startsWith(`${tidyPath(status.root).toLowerCase()}/`);
	const head = isInside ? (status.head ?? '') : '';
	const hash = at?.hash;
	const was = at?.path;
	// what a commit says does not change; the file on the disk does
	const name = [path, hash ?? `${head}|${version}`, was].join('\n');
	const [answer, setAnswer] = useState<{
		blame: FileBlame | null;
		name: string;
	}>();

	useEffect(() => {
		if (!isOn || !path) return;

		let isCurrent = true;

		void ask(name, () =>
			ipc()
				.git.blame(path, hash, was)
				.catch(() => {
					// a file of no commit, or a repository that was busy
					kept.delete(name);

					return null;
				}),
		).then((blame) => isCurrent && setAnswer({ blame, name }));

		return () => {
			isCurrent = false;
		};
	}, [hash, isOn, name, path, was]);

	return isOn && answer?.name === name ? answer.blame : null;
};

/** Forgets what was asked: for a test. */
export const forgetBlames = () => kept.clear();
