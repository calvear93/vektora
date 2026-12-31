import { describe, expect, test } from 'vitest';
import {
	addMark,
	inReadingOrder,
	type PlanMark,
	readingOf,
	reviewMessage,
	stackNotes,
} from './plan-review.model.ts';

const TEXTS = {
	about: (quote: string, text: string) => `On «${quote}»: ${text}`,
	intro: 'Correct it:',
	remove: (quote: string) => `Remove «${quote}»`,
	replace: (quote: string, text: string) => `«${quote}» → «${text}»`,
};
const markAt = (
	block: number,
	kind: PlanMark['kind'],
	quote: string,
	text = '',
): Omit<PlanMark, 'id'> => ({
	kind,
	quote,
	spans: [{ block, from: 0, to: quote.length }],
	text,
});

describe('the corrections of a plan', () => {
	const marks = [
		markAt(4, 'comment', 'the bar', 'Does it fit?'),
		markAt(1, 'remove', 'the old\n  keys'),
		markAt(2, 'replace', '60 places', ' 100 places '),
	].reduce<PlanMark[]>(addMark, []);

	test('are told in the order it is read', () => {
		expect(reviewMessage(marks, ' Add a test. ', TEXTS)).toBe(
			[
				'Correct it:',
				'',
				'1. Remove «the old keys»',
				'2. «60 places» → «100 places»',
				'3. On «the bar»: Does it fit?',
				'',
				'Add a test.',
			].join('\n'),
		);
	});

	test('with none, only what is said of all of it is told', () => {
		expect(reviewMessage([], ' Add a test ', TEXTS)).toBe(
			'Correct it: Add a test',
		);
		expect(reviewMessage([], '  ', TEXTS)).toBe('');
	});

	test('a long piece is cut', () => {
		const [mark] = addMark([], markAt(0, 'remove', 'word '.repeat(80)));
		const line = reviewMessage([mark!], '', TEXTS).split('\n')[2];

		expect(line!.length).toBeLessThan(180);
		expect(line).toMatch(/…»$/u);
	});

	test('one made twice is one, with what was said last', () => {
		const again = addMark(marks, markAt(4, 'comment', 'the bar', 'No'));

		expect(again).toHaveLength(3);
		expect(again.at(-1)).toMatchObject({ id: 4, text: 'No' });
		expect(addMark(marks, { ...marks[0]!, spans: [] })).toStrictEqual(
			marks,
		);
	});

	test('two in one block go by where they start', () => {
		const one = {
			...marks[0]!,
			id: 1,
			spans: [{ block: 0, from: 9, to: 12 }],
		};
		const other = { ...one, id: 2, spans: [{ block: 0, from: 2, to: 4 }] };

		expect(inReadingOrder([one, other]).map(({ id }) => id)).toStrictEqual([
			2, 1,
		]);
	});
});

test('notes go beside their text, and never one over another', () => {
	expect(
		stackNotes([
			{ height: 40, top: 10 },
			{ height: 40, top: 20 },
			{ height: 40, top: 300 },
		]),
	).toStrictEqual([10, 58, 300]);
});

test('a plan says how long it is, and its parts are not the ones of its code', () => {
	expect(
		readingOf(
			`# T\n\n## One\n\n\`\`\`md\n## no\n\`\`\`\n\n## Two\n${'word '.repeat(600)}`,
		),
	).toStrictEqual({ minutes: 3, sections: 2 });
	expect(readingOf('Do it')).toStrictEqual({ minutes: 1, sections: 0 });
});
