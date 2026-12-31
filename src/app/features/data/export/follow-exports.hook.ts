import { toast } from '#libs/ui-core';
import { useAtom, useSetAtom } from 'jotai';
import { useEffect, useRef } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type ExportJob } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { pushNoticeAtom } from '../../notifications/notifications.store.ts';
import { fileName } from './export.model.ts';
import {
	exportsOpenAtom,
	forgetExportAtom,
	loadExportsAtom,
	tellExportAtom,
} from './exports.store.ts';

/**
 * Follows the tables that are being taken to a file, whatever is on show, and says when
 * one ends.
 */
export const useFollowExports = () => {
	const texts = useAppTexts().data.exports;
	const load = useSetAtom(loadExportsAtom);
	const tell = useSetAtom(tellExportAtom);
	const forget = useSetAtom(forgetExportAtom);
	const pushNotice = useSetAtom(pushNoticeAtom);
	const [isOpen, setOpen] = useAtom(exportsOpenAtom);
	const say = useRef<(job: ExportJob) => void>(() => undefined);

	useEffect(() => {
		say.current = (job) => {
			const isDone = job.state === 'done';
			const title = isDone
				? texts.isDone(fileName(job))
				: texts.isCut(fileName(job));
			const tone = isDone ? 'success' : 'danger';

			pushNotice({ exportId: `${job.id}:${job.elapsed}`, title, tone });
			// in the list it is seen already
			if (document.hasFocus() && !isOpen)
				toast(title, {
					action: {
						label: texts.see,
						onSelect: () => setOpen(true),
					},
					tone,
				});
		};
	});

	useEffect(() => {
		const { exports } = ipc();
		const listening = [
			exports.onChanged((job) => {
				if (tell(job)) say.current(job);
			}),
			exports.onGone((id) => forget(id)),
		];

		void load().catch(() => undefined);

		return () => {
			for (const one of listening) void one.then((stop) => stop());
		};
	}, [forget, load, tell]);
};
