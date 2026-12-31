import { glyphBackground, LINE_GLYPHS } from './line-glyphs.model.ts';

const drawIn = (span: Element) => {
	const text = span.textContent;
	const found = [...text.matchAll(LINE_GLYPHS)];

	if (found.length === 0) return;

	const parts: (Node | string)[] = [];
	let from = 0;

	for (const { 0: glyph, index } of found) {
		if (index > from) parts.push(text.slice(from, index));

		const cell = document.createElement('span');

		cell.textContent = glyph;
		cell.dataset.lineGlyph = '';
		cell.style.background = glyphBackground(glyph);
		parts.push(cell);
		from = index + glyph.length;
	}
	if (from < text.length) parts.push(text.slice(from));
	span.replaceChildren(...parts);
};

/**
 * Draws the lines and blocks of some rows from edge to edge, as the GPU does, where the
 * screen is drawn with the fonts of the page. xterm makes the row again each time it
 * draws it, so nothing is left of the one before.
 *
 * @param element - the element of the terminal
 * @param start - the first row that was drawn
 * @param end - the last one
 */
export const drawLineGlyphs = (
	element: HTMLElement,
	start: number,
	end: number,
) => {
	const rows = element.querySelector('.xterm-rows')?.children;

	for (let at = start; rows && at <= end; at += 1)
		for (const span of rows[at]?.children ?? [])
			if (!span.querySelector('[data-line-glyph]')) drawIn(span);
};
