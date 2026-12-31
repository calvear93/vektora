import { expect, test } from 'vitest';
import { changesBetween } from './changes.model.ts';

const apply = (before: string, after: string) => {
	let text = '';
	let at = 0;

	for (const { from, insert, to } of changesBetween(before, after)) {
		text += before.slice(at, from) + insert;
		at = to;
	}

	return text + before.slice(at);
};

test('the changes make one text from the other', () => {
	const texts = [
		'',
		'a',
		'a\n',
		'\na',
		'a\nb',
		'a\nb\n',
		'x\nb\nc',
		'b',
		'\n\n',
	];

	for (const before of texts)
		for (const after of texts) expect(apply(before, after)).toBe(after);
});

test('only what is new is touched', () => {
	expect(
		changesBetween('one\ntwo\nthree', 'one\ntwo and\nthree'),
	).toStrictEqual([{ from: 7, insert: ' and', to: 7 }]);
});
