import { copyPage } from '../../drafts/page-copy.ts';
import { type CodeLabels } from './page.code.ts';

/** How long a button says that it copied. */
const COPIED_FOR = 1600;

/**
 * Gives each quote of a page a button that copies it. A quote is often what is to be
 * taken somewhere else whole: an answer drafted for someone, a message, a note. Selecting
 * it by hand takes its edges with it, or misses them.
 *
 * A quote inside another has none: the one around it copies both.
 *
 * @param root - the page
 * @param labels - what the button says
 */
export const copyQuotes = (root: HTMLElement, labels: CodeLabels) => {
	for (const quote of root.querySelectorAll('blockquote')) {
		if (quote.parentElement?.closest('blockquote')) continue;

		const copy = document.createElement('button');
		let timer: ReturnType<typeof setTimeout> | undefined;

		copy.type = 'button';
		copy.dataset.quoteCopy = '';
		copy.textContent = labels.copy;
		copy.addEventListener('click', () => {
			void (async () => {
				try {
					// what is in it, and not the line at its side
					await copyPage(quote.innerHTML);
				} catch {
					return;
				}

				copy.textContent = labels.copied;
				clearTimeout(timer);
				timer = setTimeout(() => {
					copy.textContent = labels.copy;
				}, COPIED_FOR);
			})();
		});
		quote.append(copy);
	}
};
