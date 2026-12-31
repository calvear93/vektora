import { errorWords } from '../../ipc/error-words.ts';
import { toast } from '#libs/ui-core';
import { atom } from 'jotai';
import { type Run } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configAtom, configSaved } from '../../store/config.store.ts';
import { closeSettingsAtom } from '../settings/settings-draft.store.ts';
import { openPaneAtom } from '../workspace/workspace.store.ts';
import { refreshScheduleAtom } from './schedule.store.ts';

/** Whether the history of the runs is on show. */
export const runsOpenAtom = atom(false);

const reason = errorWords;

/**
 * Goes on with a run that ended, in a tab of its own: the tool of its task on the
 * session the run had. Nothing is sent to the agent until the person writes.
 */
export const continueRunAtom = atom(null, async (get, set, run: Run) => {
	if (!(await set(closeSettingsAtom))) return;

	try {
		const launch = await ipc().schedule.continue(run.id);
		const task = get(configAtom)?.tasks.find(({ id }) => id === run.taskId);

		set(openPaneAtom, {
			id: crypto.randomUUID(),
			cwd: launch.cwd,
			kind: 'agent',
			title: launch.title,
			agent: {
				harnessId: launch.cwd,
				id: launch.id,
				providerId: task?.providerId ?? '',
				reportsState: launch.reportsState,
			},
			launch: {
				args: launch.args,
				command: launch.command,
				cwd: launch.cwd,
				env: launch.env,
			},
		});
		// the tab is what the person asked for: what covers it goes away
		set(runsOpenAtom, false);
	} catch (error) {
		toast(reason(error), { tone: 'danger' });
	}
});

/** Runs a task now. It spends tokens: only the person asks for it. */
export const runTaskAtom = atom(null, async (_get, set, taskId: string) => {
	try {
		await configSaved();
		await ipc().schedule.run(taskId);
	} catch (error) {
		toast(reason(error), { tone: 'danger' });
	}

	await set(refreshScheduleAtom);
});
