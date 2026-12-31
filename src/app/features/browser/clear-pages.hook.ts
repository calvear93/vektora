import { toast, useDialogs } from '#libs/ui-core';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { errorWords } from '../../ipc/error-words.ts';
import { ipc } from '../../ipc/ipc.ts';

/**
 * Deletes what the pages of the app keep, once the person says so.
 *
 * @returns what asks and does it
 */
export const useClearPages = () => {
	const { browser: texts } = useAppTexts();
	const { confirm } = useDialogs();

	return async () => {
		const isSure = await confirm({
			confirmLabel: texts.clearNow,
			message: texts.clearMessage,
			title: texts.clear,
			tone: 'danger',
		});

		if (!isSure) return;

		try {
			await ipc().browser.clear();
			toast(texts.cleared, { tone: 'success' });
		} catch (error) {
			toast(errorWords(error), { tone: 'danger' });
		}
	};
};
