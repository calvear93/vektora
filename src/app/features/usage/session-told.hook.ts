import { useLocale } from '#libs/ui-core';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type PullRequest } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';

/**
 * How what a session told of itself is written: what it cost, and its pull request.
 *
 * @returns what writes each, and what opens the pull request
 */
export const useSessionWords = () => {
	const { locale } = useLocale();
	const { pullStates } = useAppTexts().tabCard;

	return {
		costOf: (cost: number) =>
			new Intl.NumberFormat(locale, {
				currency: 'USD',
				style: 'currency',
			}).format(cost),
		open: ({ url }: PullRequest) =>
			void ipc()
				.files.openExternal(url)
				.catch(() => undefined),
		pullRequestOf: ({ number, state }: PullRequest) =>
			[`#${number}`, pullStates[state]].filter(Boolean).join(', '),
	};
};
