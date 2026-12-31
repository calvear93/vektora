import { describe, expect, test } from 'vitest';
import { createSeeThrough, withoutGround } from './see-through.model.ts';

const E = '\u001B[';
const encode = (text: string) => new TextEncoder().encode(text);

/** What comes out of these pieces, one after the other. */
const through = (...pieces: string[]) => {
	const pass = createSeeThrough();

	return pieces
		.map((piece) => new TextDecoder().decode(pass(encode(piece))))
		.join('');
};

describe('see-through.model', () => {
	// tests
	test.each([
		['', ''],
		['0', '0'],
		['1;31', '1;31'],
		['41', null],
		['1;48;2;10;20;30;32', '1;32'],
		['48;5;236', null],
		['38;2;48;41;40', '38;2;48;41;40'],
		['38;5;48;49', '38;5;48'],
		['48:2::1:2:3;3', '3'],
		['107;7', '7'],
	])('of the colours «%s», «%s» is left', (parameters, left) => {
		expect(withoutGround(parameters)).toBe(left);
	});

	test('the text and the other sequences pass as they were', () => {
		const text = `${E}2J${E}1;1H${E}48;2;0;0;0m▛ñ${E}m\u001B]0;title\u0007${E}?25h`;

		expect(through(text)).toBe(text.replace(`${E}48;2;0;0;0m`, ''));
	});

	test('grounds stay in what is told to keep them', () => {
		const pass = createSeeThrough();
		const text = `${E}48;2;25;76;127mab`;

		expect(new TextDecoder().decode(pass(encode(text), true))).toBe(text);
		expect(new TextDecoder().decode(pass(encode(text)))).toBe('ab');
	});

	test('a sequence cut in two is still one', () => {
		expect(through(`a${E}48;5`, `;1`, `m${E}31mb`)).toBe(`a${E}31mb`);
		expect(through('a\u001B', '[41mb')).toBe('ab');
	});
});
