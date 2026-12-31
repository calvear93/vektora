import { describe, expect, test } from 'vitest';
import { drawLineGlyphs } from './line-glyphs.ts';
import { glyphBackground } from './line-glyphs.model.ts';

const screen = (...rows: string[]) => {
	const element = document.createElement('div');

	element.innerHTML = `<div class="xterm-rows">${rows
		.map((row) => `<div>${row}</div>`)
		.join('')}</div>`;

	return element;
};

const drawn = (element: HTMLElement) =>
	[...element.querySelectorAll('[data-line-glyph]')].map(
		({ textContent }) => textContent,
	);

describe('lines and blocks drawn from edge to edge', () => {
	test('fills the whole height with the bar of a quote', () => {
		expect(glyphBackground('▎')).toContain('0 0 / 25% 100%');
	});

	test('draws the arms of a corner of a table, and a whole line as one', () => {
		expect(glyphBackground('┌').split('no-repeat, ')).toHaveLength(2);
		expect(glyphBackground('│').split('no-repeat, ')).toHaveLength(1);
		expect(glyphBackground('┼').split('no-repeat, ')).toHaveLength(2);
	});

	test('leaves letters to the font', () => {
		expect(glyphBackground('a')).toBe('');
	});

	test('takes the glyphs out of their text, which stays the same', () => {
		const element = screen(
			'<span>▎ </span><span>quoted</span>',
			'<span>├──┤ a│b</span>',
		);

		drawLineGlyphs(element, 0, 1);

		expect(drawn(element)).toEqual(['▎', '├', '──', '┤', '│']);
		expect(element.textContent).toBe('▎ quoted├──┤ a│b');
	});

	test('draws only the rows it is told, and once', () => {
		const element = screen('<span>▎</span>', '<span>▎</span>');

		drawLineGlyphs(element, 1, 1);
		drawLineGlyphs(element, 1, 5);

		expect(drawn(element)).toEqual(['▎']);
	});
});
