import { type Size } from '../shell/view.model.ts';

/** The room between two pages, and around them, in pixels. */
export const PAGE_GAP = 16;

/** Where each page is, from the top of the document: one more than pages, its end. */
export const pageTops = (sizes: readonly Size[], scale: number) => {
	const tops = [PAGE_GAP];

	for (const { height } of sizes)
		tops.push(tops.at(-1)! + Math.floor(height * scale) + PAGE_GAP);

	return tops;
};

/**
 * The page at a height of the document.
 *
 * @param tops - where each page is
 * @param height - how far from the top
 *
 * @returns the page, from 0
 */
export const pageAt = (tops: readonly number[], height: number) => {
	let low = 0;
	let high = Math.max(tops.length - 2, 0);

	while (low < high) {
		const middle = Math.ceil((low + high) / 2);

		if (tops[middle] <= height) low = middle;
		else high = middle - 1;
	}

	return low;
};

/**
 * The scale a document is drawn at.
 *
 * @param fit - how it takes its pane, or the scale the person chose
 * @param pane - the room there is
 * @param page - the size of the page on show
 *
 * @returns the scale: 1 is its own size
 */
export const pdfScale = (
	fit: number | 'page' | 'width',
	pane: Size,
	page: Size,
) => {
	if (typeof fit === 'number') return fit;
	if (pane.width <= 0 || page.width <= 0) return 1;

	const byWidth = (pane.width - 2 * PAGE_GAP) / page.width;

	return fit === 'width'
		? // a wide window does not make a page that has to be read from afar
			Math.max(0.1, Math.min(byWidth, 1.4))
		: Math.max(
				0.1,
				Math.min(byWidth, (pane.height - 2 * PAGE_GAP) / page.height),
			);
};
