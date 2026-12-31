import { describe, expect, test } from 'vitest';
import { inlineOf, plainOf } from './inline-text.model.ts';

describe('a line of Markdown', () => {
	// tests
	test('its strong words, its code and its links are told apart', () => {
		expect(
			inlineOf(
				'Use **the new one** in `a_b.ts`, see [docs](https://x.dev/a) *now*',
			),
		).toStrictEqual([
			{ kind: 'text', text: 'Use ' },
			{ kind: 'strong', text: 'the new one' },
			{ kind: 'text', text: ' in ' },
			{ kind: 'code', text: 'a_b.ts' },
			{ kind: 'text', text: ', see ' },
			{ kind: 'link', text: 'docs', url: 'https://x.dev/a' },
			{ kind: 'text', text: ' ' },
			{ kind: 'emphasis', text: 'now' },
		]);
	});

	test.each([
		'read_only_name and 2 * 3 * 4',
		'[run](javascript:alert(1))',
		'<img src=x onerror=alert(1)>',
		'one ** two',
	])('%s stays as it is written', (text) => {
		expect(inlineOf(text)).toStrictEqual([{ kind: 'text', text }]);
	});

	test('without its marks, for where only text can be', () => {
		expect(plainOf('**A** or `b`?')).toBe('A or b?');
	});
});
