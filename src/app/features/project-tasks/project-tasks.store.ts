import { atom } from 'jotai';
import { type ProjectTask, type ProjectTasks } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { filesViewAtom } from '../files/files.store.ts';
import { gitViewAtom } from '../git/git.store.ts';
import { typeOnceOpen } from '../terminal/type-once-open.ts';
import {
	defaultShellAtom,
	openTerminalAtom,
} from '../workspace/workspace.store.ts';
import { lineOf } from './project-tasks.model.ts';

/** The tasks of the project on show; nothing until they are read, or with none. */
export const projectTasksAtom = atom<ProjectTasks | null>(null);

/** The folder whose tasks are the ones that are kept, or on their way. */
const readFolderAtom = atom<string | null>(null);

/** Reads the tasks of the project on show, from its `.vscode` folder. */
export const loadProjectTasksAtom = atom(null, async (get, set) => {
	const folder =
		get(filesViewAtom)?.root ?? get(gitViewAtom)?.status?.root ?? null;

	// the ones of the project before are not offered in this one
	if (folder !== get(readFolderAtom)) set(projectTasksAtom, null);
	set(readFolderAtom, folder);

	if (folder === null) return;

	const tasks = await ipc()
		.files.vscodeTasks(folder)
		.catch(() => null);

	if (get(readFolderAtom) === folder) set(projectTasksAtom, tasks);
});

/** Runs a task of the project in a terminal of its own, in the usual shell. */
export const runProjectTaskAtom = atom(
	null,
	async (get, set, task: ProjectTask) => {
		const shell = get(defaultShellAtom);

		if (!shell) return;

		const paneId = set(
			openTerminalAtom,
			{ ...shell, env: { ...shell.env, ...task.env } },
			task.cwd,
			{ name: task.label },
		);

		if (paneId) await typeOnceOpen(paneId, `${lineOf(task, shell)}\r`);
	},
);
