import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useMemo, useState } from 'react';
import { type FileVersion } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { holds } from '../files/files-place.model.ts';
import { parentOf, tidyPath } from '../files/files.model.ts';
import { type FileCommit } from '../git/git.model.ts';
import {
	followedFolderAtom,
	gitTurnAtom,
	gitViewAtom,
} from '../git/git.store.ts';
import { documentsAtom } from '../viewers/documents.store.ts';
import { activePaneAtom } from '../workspace/workspace.store.ts';
import { countLocal, type LineCounts } from './local-versions.ts';
import { sidesOf, TIMELINE_MAX } from './timeline.model.ts';
import { lastFileAtom, timelineFileAtom } from './timeline.store.ts';

/** What was read of a file. */
interface Read<Item> {
	items: Item[];
	of: string;
	root?: string;
}

const NONE: never[] = [];

/** A version longer than this is not counted, in bytes. */
const COUNTED_BYTES = 300_000;

/**
 * What happened to the file on show, read again when it changes. Folded, nothing is read.
 *
 * @param isOpen - whether it is on show
 *
 * @returns the file, its versions and its commits
 */
export const useTimeline = (isOpen: boolean) => {
	const file = useAtomValue(timelineFileAtom);
	const keepFile = useSetAtom(lastFileAtom);
	const pane = useAtomValue(activePaneAtom);
	const stamp = useAtomValue(documentsAtom)[pane?.id ?? '']?.stamp;
	const { filesTurn } = useAtomValue(followedFolderAtom);
	const gitTurn = useAtomValue(gitTurnAtom);
	const head = useAtomValue(gitViewAtom)?.status?.head;
	const [round, setRound] = useState(0);
	const [versions, setVersions] = useState<Read<FileVersion>>();
	const [commits, setCommits] = useState<Read<FileCommit>>();

	useEffect(() => {
		if (file) keepFile(file);
	}, [file, keepFile]);

	useEffect(() => {
		if (!isOpen || !file) return;

		let isCurrent = true;

		void ipc()
			.history.versions(file)
			.catch(() => NONE)
			.then((items) => {
				if (isCurrent) setVersions({ items, of: file });
			});

		return () => {
			isCurrent = false;
		};
	}, [file, filesTurn, isOpen, round, stamp]);

	useEffect(() => {
		if (!isOpen || !file) return;

		let isCurrent = true;
		const read = async () => {
			const root = tidyPath(await ipc().files.root(parentOf(file)));

			if (!holds(root, file)) return { items: NONE, of: file };

			return {
				items: await ipc().git.fileLog(
					root,
					file.slice(root.replace(/\/$/u, '').length + 1),
					TIMELINE_MAX,
				),
				of: file,
				root,
			};
		};

		// a file of no repository has no commits
		void read()
			.catch(() => ({ items: NONE, of: file }))
			.then((found) => {
				if (isCurrent) setCommits(found);
			});

		return () => {
			isCurrent = false;
		};
	}, [file, gitTurn, head, isOpen]);

	const isRead = versions?.of === file && commits?.of === file;

	return {
		commits: isRead ? commits.items : NONE,
		file,
		isRead,
		readAgain: () => setRound((count) => count + 1),
		root: isRead ? commits.root : undefined,
		versions: isRead ? versions.items : NONE,
	};
};

/**
 * The lines each version changed, told as they are counted: one after another, so that a
 * long history does not read all of it at once.
 *
 * @param isOn - whether they are on show
 * @param file - the file
 * @param versions - its versions
 *
 * @returns the counts of each version, by its id
 */
export const useLineCounts = (
	isOn: boolean,
	file: string | null,
	versions: readonly FileVersion[],
) => {
	const [found, setFound] = useState<{
		counts: ReadonlyMap<string, LineCounts>;
		of: readonly FileVersion[];
	}>();

	useEffect(() => {
		if (!isOn || !file || versions.length === 0) return;

		let isCurrent = true;

		void (async () => {
			const counts = new Map<string, LineCounts>();

			for (const { bytes, id } of versions.slice(0, TIMELINE_MAX)) {
				const sides = sidesOf(versions, id);

				// the first one has nothing to be told against
				if (bytes > COUNTED_BYTES || sides.from === null) continue;

				try {
					counts.set(id, await countLocal(file, sides));
				} catch {
					// it is not kept any more: it is told without its lines
				}
				if (!isCurrent) return;
			}

			setFound({ counts, of: versions });
		})();

		return () => {
			isCurrent = false;
		};
	}, [file, isOn, versions]);

	return useMemo(
		() =>
			isOn && found?.of === versions
				? found.counts
				: new Map<string, LineCounts>(),
		[found, isOn, versions],
	);
};
