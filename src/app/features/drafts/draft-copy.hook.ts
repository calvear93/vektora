import { toast } from '#libs/ui-core';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type CopyAs } from './draft-copy.ts';
import { type Draft } from './drafts.model.ts';

/**
 * Copies a draft and says so. What reads its Markdown comes when it is first needed.
 *
 * @returns what copies it
 */
export const useCopyDraft = () => {
	const texts = useAppTexts().drafts;

	return async (draft: Draft, as: CopyAs) => {
		try {
			const { copyDraft } = await import('./draft-copy.ts');

			await copyDraft(draft, as);
			toast(texts.copied[as], { tone: 'success' });
		} catch {
			toast(texts.notCopied, { tone: 'danger' });
		}
	};
};
