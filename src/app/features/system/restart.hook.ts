import { useDialogs } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configSaved } from '../../store/config.store.ts';
import {
	closeSettingsAtom,
	hasPendingAtom,
} from '../settings/settings-draft.store.ts';

/**
 * What ends the app and opens it again, once the person agrees: what is being written
 * goes first, and they are told when something runs in a terminal.
 *
 * @param message - what they are told when nothing runs
 *
 * @returns asks, and does it
 */
export const useRestart = (message?: string) => {
	const texts = useAppTexts().vault;
	const dialogs = useDialogs();
	const hasPending = useSetAtom(hasPendingAtom);
	const closeSettings = useSetAtom(closeSettingsAtom);

	return async () => {
		// what is changed and not applied would be lost with the app
		if (hasPending() && !(await closeSettings())) return;

		await configSaved();

		const isBusy =
			(
				await ipc()
					.sessionsBusy()
					.catch(() => [])
			).length > 0;
		const isSure = await dialogs.confirm({
			confirmLabel: texts.restartNow,
			message: isBusy
				? texts.restartBusy
				: (message ?? texts.restartMessage),
			icon: 'refresh',
			title: texts.restartTitle,
			tone: isBusy ? 'danger' : undefined,
		});

		if (isSure) await ipc().vault.restart();
	};
};
