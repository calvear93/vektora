import { describe, expect, test } from 'vitest';
import { surveyOn, surveyTone } from './claude-survey.model.ts';

const RULE = '─'.repeat(60);
const rowsOf = (...rows: string[]) =>
	rows.map((text) => ({ firm: text, text }));
const RATING = [
	'● How is Claude doing this session? (optional)',
	'  1: Bad    2: Fine   3: Good   0: Dismiss',
];

describe(surveyOn, () => {
	test('how it is doing is read with the keys it says', () => {
		expect(
			surveyOn(rowsOf('● Listo', '', ...RATING, '', RULE, '❯', RULE)),
		).toStrictEqual({
			isFree: true,
			kind: 'rating',
			question: 'How is Claude doing this session? (optional)',
			options: [
				{ key: '1', label: 'Bad' },
				{ key: '2', label: 'Fine' },
				{ key: '3', label: 'Good' },
				{ key: '0', label: 'Dismiss' },
			],
		});
	});

	test('giving the session away is another question, cut in rows when narrow', () => {
		const survey = surveyOn(
			rowsOf(
				'● Can Anthropic look at your session transcript',
				'  to help us improve Claude Code?',
				'  Learn more: https://code.claude.com/docs',
				'  1: Yes   2: No',
				"  3: Don't ask again",
				RULE,
				'❯',
				RULE,
			),
		);

		expect(survey?.kind).toBe('share');
		expect(survey?.question).toBe(
			'Can Anthropic look at your session transcript to help us improve Claude Code?',
		);
		expect(survey?.options.map(({ label }) => label)).toStrictEqual([
			'Yes',
			'No',
			"Don't ask again",
		]);
	});

	test('what is written in the box is told, and what Claude suggests in it is not', () => {
		const rows = rowsOf(...RATING, RULE, '❯ hola', RULE);

		expect(surveyOn(rows)?.isFree).toBe(false);

		rows[3] = { firm: '❯', text: '❯ Try "fix lint errors"' };

		expect(surveyOn(rows)?.isFree).toBe(true);
	});

	test('what is written in the second row counts too', () => {
		expect(
			surveyOn(rowsOf(...RATING, RULE, '❯', '  hola', RULE))?.isFree,
		).toBe(false);
	});

	test.each([
		['no box', RATING],
		['no way to answer it', [RATING[0]!, RULE, '❯', RULE]],
		[
			'an answer that speaks of it',
			[...RATING, '', 'So you press a number.', RULE, '❯', RULE],
		],
		[
			'a list with numbers',
			['● Steps', '  1: Build  2: Test', RULE, '❯', RULE],
		],
		['one key for two', [RATING[0]!, '  1: A   1: B', RULE, '❯', RULE]],
		['nothing', []],
	])('%s is no question', (_, rows) => {
		expect(surveyOn(rowsOf(...rows))).toBeUndefined();
	});
});

describe('the menu that takes the place of the box', () => {
	const MENU = [
		'✻ Worked for 19m 57s · done 1:48 p.m.',
		'',
		RULE,
		'  Can Anthropic look at your session transcript to help us improve Claude Code?',
		'',
		'  Learn more: https://code.claude.com/docs/en/data-usage#session-quality-surveys',
		'',
		'  ❯ No',
		'    Yes',
		"    Don't ask again",
		'',
		'  enter to confirm · esc to close',
	];

	test('is read with where its cursor is', () => {
		expect(surveyOn(rowsOf(...MENU, '', ''))).toStrictEqual({
			cursor: '1',
			isFree: true,
			kind: 'share',
			question:
				'Can Anthropic look at your session transcript to help us improve Claude Code?',
			options: [
				{ key: '1', label: 'No' },
				{ key: '2', label: 'Yes' },
				{ key: '3', label: "Don't ask again" },
			],
		});
	});

	test('is the same one when its question and its link are cut in rows', () => {
		const narrow = [...MENU];

		narrow.splice(
			3,
			3,
			'  Can Anthropic look at your session transcript',
			'  to help us improve Claude Code?',
			'',
			'  Learn more: https://code.claude.com/docs/en/',
			'  data-usage#session-quality-surveys',
		);
		narrow.splice(9, 2, '    No', '  ❯ Yes');

		const survey = surveyOn(rowsOf(...narrow));

		expect(survey?.question).toBe(
			'Can Anthropic look at your session transcript to help us improve Claude Code?',
		);
		expect(survey?.cursor).toBe('2');
		expect(survey?.options).toHaveLength(3);
	});

	test.each([
		['of something else', MENU.with(3, '  Delete the session?')],
		['with something after it', [...MENU, 'So you press Enter.']],
		['with no cursor', MENU.with(7, '    No')],
		['with two cursors', MENU.with(8, '  ❯ Yes')],
		['that was answered', [...MENU, RULE, '❯', RULE]],
		['with no line over it', MENU.toSpliced(2, 1)],
	])('one %s is no question', (_, rows) => {
		expect(surveyOn(rowsOf(...rows))).toBeUndefined();
	});
});

describe('the colour of an answer', () => {
	test('tells how Claude is doing: bad, fine and good', () => {
		const tones = ['Bad', 'Fine', 'Good', 'Dismiss'].map((label) =>
			surveyTone({ kind: 'rating' }, { key: '1', label }),
		);

		expect(tones).toStrictEqual(['danger', 'warning', 'success', undefined]);
	});

	test('never invites to give the session away', () => {
		expect(
			surveyTone({ kind: 'share' }, { key: '1', label: 'Yes' }),
		).toBeUndefined();
		expect(
			surveyTone({ kind: 'share' }, { key: '2', label: 'Good' }),
		).toBeUndefined();
	});
});
