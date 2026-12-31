import { toast } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { errorWords } from '../../../ipc/error-words.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { followedFolderAtom, refreshGitAtom } from '../../git/git.store.ts';

/** What a file is compared with: what is staged, or a commit or a branch. */
export interface Against {
	/** `null` for what is staged; else `HEAD`, a hash or a branch. */
	at: string | null;
	/** How it is called. */
	label: string;
}

/**
 * What a file is compared with, to mark what changed in it: read with the file, and again
 * when the repository changes (a commit, a stage) or the file is saved.
 *
 * @param path - the file, whole
 * @param stamp - what tells the text on the disk from any other it had
 *
 * @returns the text, what it is of, and what changes both
 */
export const useFileBase = (path: string, stamp: string | undefined) => {
	const texts = useAppTexts().viewers;
	const { filesTurn } = useAtomValue(followedFolderAtom);
	const refreshGit = useSetAtom(refreshGitAtom);
	const [held, setHeld] = useState<{ name: string; text: string | null }>();
	const [chosen, setChosen] = useState<{ against: Against; path: string }>();
	const against = chosen?.path === path ? chosen.against : null;
	const at = against?.at ?? null;
	const name = `${path}\n${at ?? ''}`;

	useEffect(() => {
		if (!path) return;

		let isCurrent = true;

		void (async () => {
			try {
				const text =
					at === null
						? await ipc().git.base(path)
						: // it was not there: all of it is new
							((await ipc().git.textAt(path, at)) ?? '');

				if (isCurrent) setHeld({ name, text });
			} catch (error) {
				if (!isCurrent) return;

				setHeld({ name, text: null });
				// asked for by the person: they are told why there is nothing
				if (at !== null) toast(errorWords(error), { tone: 'warning' });
			}
		})();

		return () => {
			isCurrent = false;
		};
	}, [at, filesTurn, name, path, stamp]);

	const base = held?.name === name ? held.text : null;

	/** One change of the file, taken from its box: staged over what was shown. */
	const stage = async (staged: string) => {
		if (at !== null || base === null) return;

		try {
			const isDone = await ipc().git.stageBase(path, base, staged);

			// the marks are told against it right away
			setHeld({
				name,
				text: isDone ? staged : await ipc().git.base(path),
			});
			toast(isDone ? texts.stagedChange : texts.stageChanged, {
				tone: isDone ? 'success' : 'warning',
			});
			await refreshGit(true);
		} catch (error) {
			toast(errorWords(error), { tone: 'danger' });
		}
	};

	return {
		against,
		base,
		compareWith: (next: Against) => setChosen({ against: next, path }),
		// what is compared with a commit cannot be staged over it
		stage: at === null ? (staged: string) => void stage(staged) : undefined,
	};
};
