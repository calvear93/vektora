import { Marked } from 'marked';
import { type Draft } from './drafts.model.ts';
import { copyPage, pageHtml, pageText } from './page-copy.ts';

const marked = new Marked({ breaks: true, gfm: true });

// what is code is told as it is: nothing of it is a mark
const pageOf = ({ kind, markdown }: Draft) => {
	if (kind !== 'code') return marked.parse(markdown, { async: false });

	const pre = document.createElement('pre');

	pre.textContent = markdown;

	return pre.outerHTML;
};

/**
 * A draft as HTML to paste: only what a mail has, with nothing that runs or is fetched.
 *
 * @param draft - the draft
 *
 * @returns its HTML
 */
export const draftHtml = (draft: Draft) => pageHtml(pageOf(draft));

/**
 * A draft as text to paste where there is no format: its marks are gone, its lists and
 * its lines stay.
 *
 * @param draft - the draft
 *
 * @returns its text
 */
export const draftText = (draft: Draft) =>
	draft.kind === 'code' ? draft.markdown : pageText(pageOf(draft));

/** How a draft is copied. */
export type CopyAs = 'format' | 'markdown' | 'text';

/**
 * Copies a draft.
 *
 * @param draft - the draft
 * @param as - with its format, for a mail or a chat; as text alone; or as it was written
 */
export const copyDraft = (draft: Draft, as: CopyAs): Promise<void> => {
	if (as !== 'format')
		return navigator.clipboard.writeText(
			as === 'text' ? draftText(draft) : draft.markdown,
		);

	return copyPage(pageOf(draft));
};
