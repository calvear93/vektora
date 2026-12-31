import { atom } from 'jotai';
import { errorWords } from '../../../ipc/error-words.ts';
import { type LoadEvent, type LoadSecond } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { nameOf } from '../../files/files.model.ts';
import { isTrusted } from '../../viewers/http/http-trust.model.ts';
import {
	httpTrustAtom,
	prepareHttpAtom,
} from '../../viewers/http/http.store.ts';
import { boundLoad } from './load.model.ts';
import { roundOf } from './run.model.ts';
import { changeRunAtom, rootOf, runsAtom } from './runs.store.ts';

/**
 * Tries how a server holds with the requests that were chosen. It is stopped as a run is
 * (`stopRunAtom`): what came until then stays.
 */
export const startLoadAtom = atom(
	null,
	async (get, set, { path, tabId }: { path: string; tabId: string }) => {
		const run = get(runsAtom)(tabId);

		if (run.runId) return;

		const id = crypto.randomUUID();
		const trust = get(httpTrustAtom);
		const seconds: LoadSecond[] = [];
		const isCurrent = () => get(runsAtom)(tabId).runId === id;
		const hear = (event: LoadEvent) => {
			if (event.kind !== 'tick') return;

			seconds.push(event.second);
			if (isCurrent())
				set(changeRunAtom, { loadSeconds: [...seconds], tabId });
		};

		set(changeRunAtom, {
			isStopping: false,
			loadReport: undefined,
			loadSeconds: [],
			problem: undefined,
			runId: id,
			tabId,
		});

		try {
			const report = await ipc().collections.load(
				{
					...boundLoad(run.load),
					files: run.files.map(({ name, path: whole, text }) => ({
						name,
						path: whole,
						text,
						trusted: isTrusted(trust, whole, text),
					})),
					id,
					name: nameOf(path),
					pauseMs: 0,
					repeat: 1,
					requests: roundOf(run.plan).map(({ file, index }) => ({
						file: run.files.findIndex(({ name }) => name === file),
						index,
					})),
					root: rootOf(path),
					stopOnFailure: false,
				},
				hear,
			);

			if (isCurrent())
				set(changeRunAtom, {
					loadReport: report,
					loadSeconds: report.secondsTold,
					runId: undefined,
					tabId,
				});
		} catch (error) {
			if (isCurrent())
				set(changeRunAtom, {
					problem: errorWords(error),
					runId: undefined,
					tabId,
				});
		}

		// what the requests left for this session is told where the values are
		void set(prepareHttpAtom);
	},
);
