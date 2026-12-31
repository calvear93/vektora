import { expect, test } from 'vitest';
import { insertedText } from './insert.model.ts';

test('nothing in a text can end the paste, or send it', () => {
	const evil = '@a\u001B[201~\rrm -rf x\r\u009B201~\u0003.ts ';

	for (const isBracketed of [true, false])
		for (const mark of ['\u001B', '\u009B', '\u0003', '\r'])
			expect(
				insertedText(evil, isBracketed).includes(mark),
				`${mark.codePointAt(0)}, ${isBracketed}`,
			).toBe(mark === '\r' && isBracketed);
	// a program that takes each line as an order is given one, and it is not ended
	expect(insertedText(evil, false)).toBe('@a[201~ rm -rf x 201~.ts ');
});

test('a text of many lines stays as it is where it is known to be pasted', () => {
	expect(insertedText('one\n\ttwo\n', true)).toBe('one\n\ttwo\n');
	expect(insertedText('one\n\ttwo\n', false)).toBe('one two');
	expect(insertedText('@src/a.ts ', false)).toBe('@src/a.ts ');
});
