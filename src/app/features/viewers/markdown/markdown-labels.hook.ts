import { useAppTexts } from '../../../i18n/texts.hook.ts';

/**
 * What a page of Markdown says, in the language of the app.
 *
 * @returns the words of a page, by the name it is shown with
 */
export const useMarkdownLabels = () => {
	const texts = useAppTexts().viewers;

	return (name: string) => ({
		...texts.markdown,
		brokenImage: texts.brokenImage,
		loading: texts.loading,
		preview: texts.previewOf(name),
	});
};
