import { toast, useDialogs } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { type Diff } from '../../diff-engine/diff.model.ts';
import { type FileVersions } from '../git.model.ts';
import { gitRunAtom, reason, type ShownDiff } from '../git.store.ts';
import { fileName, unstagedPaths } from '../git.model.ts';
import { type ChosenRows, type PartAction, planPart } from './review.model.ts';
import { undoPartAtom, writePartAtom } from './review.store.ts';

export interface PartOf {
	/** The text after, as the person has it now. */
	modified: string;
	shown: ShownDiff;
	versions: FileVersions;
}

/**
 * What is done with a change, or with some of it. Nothing is written over what the
 * person did not see: when the file changed meanwhile, it is read again and they are
 * told.
 *
 * @returns the actions
 */
export const usePartActions = () => {
	const texts = useAppTexts().git;
	const dialogs = useDialogs();
	const run = useSetAtom(gitRunAtom);
	const write = useSetAtom(writePartAtom);
	const undoPart = useSetAtom(undoPartAtom);

	/** Does it, and tells what went wrong. */
	const attempt = async (doing: () => Promise<boolean | undefined>) => {
		try {
			const isDone = await doing();

			if (isDone === false)
				toast(texts.review.changedMeanwhile, { tone: 'warning' });

			return isDone ?? false;
		} catch (error) {
			toast(reason(error), { tone: 'danger' });

			return false;
		}
	};

	const whole = async (
		action: PartAction,
		{
			originalPath,
			path,
			state,
		}: { originalPath?: string | null; path: string; state?: string },
	) => {
		if (
			action === 'discard' &&
			!(await dialogs.confirm({
				confirmLabel: texts.discard,
				icon: 'undo',
				title: texts.discardTitle(fileName(path)),
				tone: 'danger',
				message:
					state === 'untracked'
						? texts.discardUntracked
						: texts.discardMessage,
			}))
		)
			return false;

		return run({
			run: (dir) =>
				ipc().git[action](
					dir,
					action === 'unstage'
						? unstagedPaths([{ originalPath, path }])
						: [path],
				),
			scope: 'index',
		});
	};

	/** Writes what the person typed to the file. */
	const save = ({ modified, shown, versions }: PartOf) =>
		attempt(() =>
			write({
				before: versions.modified,
				dir: shown.dir,
				expected: versions.modifiedId,
				path: shown.path,
				target: 'file',
				text: modified,
			}),
		);

	return {
		whole,
		/** Takes or leaves some of a change. */
		part: async (
			action: PartAction,
			{ modified, shown, versions }: PartOf,
			diff: Diff,
			chosen: ChosenRows,
		) => {
			const plan = planPart(action, versions, modified, diff, chosen);

			if (plan.kind === 'whole') {
				// git takes it from the file: what is typed here goes to it first
				if (
					action === 'stage' &&
					modified !== versions.modified &&
					!(await save({ modified, shown, versions }))
				)
					return false;

				return whole(action, {
					path: shown.path,
					state:
						versions.originalId === null ? 'untracked' : undefined,
				});
			}

			return attempt(async () => {
				const isDone = await write({
					before:
						plan.expected === null
							? null
							: action === 'stage'
								? versions.original
								: versions.modified,
					dir: shown.dir,
					expected: plan.expected,
					path: shown.path,
					target: plan.target,
					text: plan.text,
				});

				if (isDone && action === 'discard')
					toast(texts.review.discarded, { tone: 'info' });

				return isDone;
			});
		},
		save,
		undo: () => attempt(() => undoPart()),
	};
};
