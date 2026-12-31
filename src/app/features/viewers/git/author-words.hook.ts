import { useLocale } from '#libs/ui-core';
import { useMemo } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { agoOf } from '../../git/git.model.ts';

/**
 * What an editor says of who wrote its lines, in the language of the app.
 *
 * @returns the words
 */
export const useAuthorWords = () => {
	const texts = useAppTexts().viewers.git;
	const { locale } = useLocale();

	return useMemo(
		() => ({
			label: texts.authors,
			uncommitted: texts.uncommitted,
			when: (time: number) =>
				agoOf(new Date(time * 1000).toISOString(), locale),
		}),
		[locale, texts],
	);
};
