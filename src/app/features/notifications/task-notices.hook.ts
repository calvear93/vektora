import { useSetAtom } from 'jotai';
import { useEffect } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { type NoticeTone } from './notifications.model.ts';
import { pushNoticeAtom } from './notifications.store.ts';

/** How the end of a run is drawn. */
const TONES: Record<string, NoticeTone> = {
	failed: 'danger',
	ok: 'success',
	timeout: 'danger',
};

/**
 * Keeps a notice of each run of a task that ends while the app is open: what was
 * done by itself is not missed. The runs that had ended before are not news.
 */
export const useTaskNotices = () => {
	const texts = useAppTexts().tasks;
	const pushNotice = useSetAtom(pushNoticeAtom);

	useEffect(() => {
		let known: Set<string> | null = null;
		let isCurrent = true;

		const read = async () => {
			try {
				const runs = await ipc().schedule.runs();
				const ended = runs.filter(({ endedAt }) => endedAt !== null);

				if (!isCurrent) return;

				// a step of a flow is told by its flow, once: not one by one as tasks
				for (const run of ended)
					if (known && !known.has(run.id) && run.trigger !== 'flow')
						pushNotice({
							runId: run.id,
							body: run.summary || undefined,
							title: `${run.taskName}: ${texts.status[run.status]}`,
							tone: TONES[run.status] ?? 'warning',
						});

				known = new Set(ended.map(({ id }) => id));
			} catch {
				// the runs could not be read: the next change reads them again
			}
		};
		const listening = ipc().schedule.onChanged(() => void read());

		void read();

		return () => {
			isCurrent = false;
			void (async () => (await listening)())();
		};
	}, [pushNotice, texts]);
};
