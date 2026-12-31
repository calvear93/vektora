import { atom } from 'jotai';
import { type ExportJob, type ExportSpec } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { type ExportAsk, isGoing } from './export.model.ts';

/** What is being asked to be taken to a file, while its form is open. */
export const exportAskAtom = atom<ExportAsk | null>(null);

/** The ones there are, by their id. */
const jobsAtom = atom<Readonly<Record<string, ExportJob>>>({});

/** The ones there are, the last one first. */
export const exportsAtom = atom((get) =>
	Object.values(get(jobsAtom)).toSorted(
		(one, other) => other.created - one.created,
	),
);

/** The ones that go, or wait for their turn. */
export const goingExportsAtom = atom((get) => get(exportsAtom).filter(isGoing));

/** Whether the list of them is open. */
export const exportsOpenAtom = atom(false);

/** Reads them all: the ones another run of the app left too. */
export const loadExportsAtom = atom(null, async (_get, set) => {
	const jobs = await ipc().exports.list();

	set(jobsAtom, (now) => ({
		...Object.fromEntries(jobs.map((job) => [job.id, job])),
		// what was told while they were read is newer
		...now,
	}));
});

/**
 * Takes what is told of one.
 *
 * @returns whether it ended just now, well or not
 */
export const tellExportAtom = atom(null, (get, set, job: ExportJob) => {
	const before = get(jobsAtom)[job.id];

	set(jobsAtom, (now) => ({ ...now, [job.id]: job }));

	return (
		before !== undefined &&
		isGoing(before) &&
		(job.state === 'done' || job.state === 'failed')
	);
});

export const forgetExportAtom = atom(null, (_get, set, id: string) =>
	set(jobsAtom, ({ [id]: _gone, ...rest }) => rest),
);

/** Puts one to be done, and shows it. */
export const startExportAtom = atom(
	null,
	async (_get, set, spec: ExportSpec) => {
		const job = await ipc().exports.start(spec);

		// it may have told more than this while it was answered
		set(jobsAtom, (now) => ({ [job.id]: job, ...now }));
		set(exportsOpenAtom, true);
	},
);
