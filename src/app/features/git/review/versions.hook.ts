import { useAtomValue } from 'jotai';
import { useEffect, useMemo, useRef, useState } from 'react';
import { type FileVersions } from '../git.model.ts';
import {
	followedFolderAtom,
	gitTurnAtom,
	gitViewAtom,
	reason,
	type ShownDiff,
} from '../git.store.ts';
import { type Draft, writtenPartsAtom } from './review.store.ts';
import {
	isOfNow,
	isSame,
	knownVersions,
	readVersions,
} from './versions.cache.ts';

export interface Loaded {
	of: ShownDiff;
	error?: string;
	versions?: FileVersions;
}

/** How long the change before stays while the next one is read, in milliseconds. */
const PATIENCE = 150;

/** What tells the state of the repository a change is of: it is read again with it. */
const useBeat = (shown: ShownDiff | null) => {
	const status = useAtomValue(gitViewAtom)?.status;
	const turn = useAtomValue(gitTurnAtom);
	const { filesTurn } = useAtomValue(followedFolderAtom);

	// a commit does not change
	if (!shown || !isOfNow(shown)) return '';

	const file = status?.files.find(({ path }) => path === shown.path);

	return [
		turn,
		filesTurn,
		status?.head,
		file?.staged,
		file?.unstaged,
		file?.conflict,
	].join('|');
};

/**
 * The change to draw: the one that was chosen, once it was read. Until then the one
 * before stays, but not for long: past that, it is said that it is being read. The ones
 * beside it are read too, as they are what is looked at next.
 *
 * @param shown - the change that was chosen
 * @param beside - the ones before and after it
 *
 * @returns the change to draw
 */
export const useReadyDiff = (
	shown: ShownDiff | null,
	beside: readonly ShownDiff[],
) => {
	const beat = useBeat(shown);
	const [ready, setReady] = useState(shown);
	const now = useRef({ beat, beside });
	const isKnown = shown !== null && knownVersions(shown) !== undefined;

	useEffect(() => {
		now.current = { beat, beside };
	});

	useEffect(() => {
		if (!shown) return;

		let isCurrent = true;
		const settle = () => {
			if (isCurrent) setReady(shown);
		};
		const timer = setTimeout(settle, PATIENCE);

		void readVersions(shown, now.current.beat)
			.catch(() => undefined)
			.then(async () => {
				settle();
				// one after another: they do not slow down what is on show
				for (const one of now.current.beside) {
					if (!isCurrent) return;
					if (!knownVersions(one))
						await readVersions(one, now.current.beat).catch(
							() => undefined,
						);
				}
			});

		return () => {
			isCurrent = false;
			clearTimeout(timer);
		};
	}, [shown]);

	return isKnown ? shown : ready;
};

/** A break of any kind, as an editor has it. */
const unbroken = (text: string) => text.replaceAll(/\r\n?/gu, '\n');

/**
 * The two versions of the change on show, read again when the repository changes. What the
 * person typed over the file stays theirs: when somebody else changes the file meanwhile,
 * what they were typing over is still on show, and the new one is told apart.
 *
 * @param shown - the change on show
 * @param draft - what the person has typed over the file and not saved
 *
 * @returns the versions on show, the text typed over them, and the ones that are newer
 */
export const useVersions = (shown: ShownDiff, draft: Draft | undefined) => {
	const beat = useBeat(shown);
	const [read, setLoaded] = useState<Loaded | null>(null);
	const written = useAtomValue(writtenPartsAtom);
	// one that was read before is on show from the first moment
	const known = knownVersions(shown);
	const latest = useMemo<Loaded | null>(
		() =>
			read?.of === shown
				? read
				: known
					? { of: shown, versions: known }
					: null,
		[known, read, shown],
	);
	const now = useRef(latest);

	useEffect(() => {
		now.current = latest;
	});

	useEffect(() => {
		let isCurrent = true;

		void readVersions(shown, beat).then(
			(versions) => {
				if (!isCurrent) return;

				const held = now.current;

				setLoaded(
					held?.of === shown && isSame(held.versions, versions)
						? held
						: { of: shown, versions },
				);
			},
			(error: unknown) => {
				if (isCurrent) setLoaded({ error: reason(error), of: shown });
			},
		);

		return () => {
			isCurrent = false;
		};
	}, [beat, shown]);

	const versions = latest?.versions;
	// what was written here is not news, though it is read before the writing is done
	const own = written.findLast(
		({ dir, path, target }) =>
			target === 'file' && dir === shown.dir && path === shown.path,
	);
	const isNews =
		draft !== undefined &&
		versions !== undefined &&
		versions.modifiedId !== draft.base.modifiedId &&
		versions.modifiedId !== own?.after &&
		unbroken(versions.modified) !== draft.text;
	const base = isNews ? draft.base : versions;

	return {
		loaded: isNews ? { of: shown, versions: draft.base } : latest,
		/** What is typed and is not in the file. */
		mine:
			draft && base && draft.text !== unbroken(base.modified)
				? draft.text
				: null,
		newer: isNews ? versions : null,
	};
};
