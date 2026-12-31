import { useDialogs } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { gitRunAtom, gitViewAtom } from './git.store.ts';

/**
 * Goes to a branch of the repository of the current pane. With changes that are not
 * committed, the person says so first.
 *
 * @returns what goes to a branch, by its name
 */
export const useSwitchBranch = () => {
	const texts = useAppTexts().git;
	const dialogs = useDialogs();
	const status = useAtomValue(gitViewAtom)?.status;
	const run = useSetAtom(gitRunAtom);

	return async (name: string) => {
		const isSure =
			!status ||
			status.files.length === 0 ||
			(await dialogs.confirm({
				confirmLabel: texts.switchBranch,
				message: texts.switchMessage,
				icon: 'git-branch',
				title: texts.switchTitle(name),
			}));

		if (isSure)
			void run({
				done: texts.switched(name.replace(/^origin\//u, '')),
				run: (folder) => ipc().git.switchBranch(folder, name),
			});
	};
};
