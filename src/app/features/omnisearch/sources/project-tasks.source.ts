import { type AppTexts } from '../../../i18n/en.ts';
import { type ProjectTask, type ProjectTasks } from '../../../ipc/ipc.model.ts';
import { nameOf } from '../../files/files.model.ts';
import { type SearchItem } from '../omnisearch.model.ts';

/**
 * The tasks the project on show has in its `.vscode` folder, to run one.
 *
 * @param project - its tasks, when it has them
 * @param texts - the texts of the app
 * @param lineOf - what a task runs, as it is written in the shell
 * @param run - runs one, once the person says so where they have to
 *
 * @returns the tasks, as the project has them
 */
export const projectTaskItems = (
	project: ProjectTasks | null,
	texts: AppTexts,
	lineOf: (task: ProjectTask) => string,
	run: (task: ProjectTask) => void,
): SearchItem[] =>
	(project?.tasks ?? []).map((task): SearchItem => ({
		id: `project-task:${project?.folder}:${task.label}`,
		action: texts.search.actions.run,
		color: 'blue',
		detail: `${nameOf(project?.folder ?? '')} · ${lineOf(task)}`,
		icon: 'play',
		keywords: ['task', 'tarea', 'vscode', 'script'],
		kind: 'task',
		label: texts.projectTasks.item(task.label),
		run: () => run(task),
		scope: 'commands',
	}));
