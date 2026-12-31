import { toast } from '#libs/ui-core';
import { atom } from 'jotai';
import { errorWords } from '../../ipc/error-words.ts';
import { type Run, type ScheduleInfo } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';

/** What the schedule says of each task now; nothing before it was asked. */
export const scheduleInfoAtom = atom<ScheduleInfo | null>(null);

/** The runs, the newest first; nothing before they were asked for. */
export const runsAtom = atom<Run[] | null>(null);

/** Reads again what is due, what runs and what ran. */
export const refreshScheduleAtom = atom(null, async (_get, set) => {
	try {
		const [info, runs] = await Promise.all([
			ipc().schedule.info(),
			ipc().schedule.runs(),
		]);

		set(scheduleInfoAtom, info);
		set(runsAtom, runs);
	} catch (error) {
		toast(errorWords(error), { tone: 'danger' });
	}
});
