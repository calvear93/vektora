import { useDialogs } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type ProjectTask } from '../../ipc/ipc.model.ts';
import { configOf } from '../../store/config.store.ts';
import { defaultShellAtom } from '../workspace/workspace.store.ts';
import { isTrustedFolder, lineOf } from './project-tasks.model.ts';
import {
	loadProjectTasksAtom,
	projectTasksAtom,
	runProjectTaskAtom,
} from './project-tasks.store.ts';
import styles from './ProjectTasks.module.css';

/**
 * The tasks of the project on show, read as this is, and what runs one. In a repository
 * the person does not trust, what would run is shown first, and it waits for a yes.
 *
 * @returns the tasks, how each is written in the shell, and what runs one
 */
export const useProjectTasks = () => {
	const texts = useAppTexts().projectTasks;
	const dialogs = useDialogs();
	const project = useAtomValue(projectTasksAtom);
	const load = useSetAtom(loadProjectTasksAtom);
	const runTask = useSetAtom(runProjectTaskAtom);
	const shell = useAtomValue(defaultShellAtom);
	const trusted =
		useAtomValue(configOf('git'))?.git.trustedRepositories ?? [];

	useEffect(() => {
		void load();
	}, [load]);

	const written = (task: ProjectTask) =>
		lineOf(task, shell ?? { command: '' });

	const run = async (task: ProjectTask) => {
		const isSure =
			isTrustedFolder(project?.folder ?? '', trusted) ||
			(await dialogs.confirm({
				confirmLabel: texts.run,
				icon: 'play',
				title: texts.runTitle(task.label),
				message: (
					<span className={styles.ask}>
						<span>{texts.runMessage}</span>
						<code className={styles.line}>
							{[
								...Object.entries(task.env).map(
									([name, value]) => `${name}=${value}`,
								),
								written(task),
							].join('\n')}
						</code>
						<span>{texts.runIn(task.cwd)}</span>
					</span>
				),
			}));

		if (isSure) await runTask(task);
	};

	return { lineOf: written, project, run };
};
