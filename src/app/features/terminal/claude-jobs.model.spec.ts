import { describe, expect, test } from 'vitest';
import { jobsSaidOn } from './claude-jobs.model.ts';

const cellsOf = (row: string) =>
	[...row].flatMap((text) =>
		text === '😀'
			? [
					{ isDim: false, text },
					{ isDim: false, text: '' },
				]
			: [{ isDim: false, text }],
	);

const EDGE = '─'.repeat(40);
const UNDER = '  ⏸ manual mode on · 1 shell · ↓ to manage';
const screen = (...under: string[]) =>
	['✻ Cogitated · 1 shell still running', EDGE, '❯ ', EDGE, ...under].map(
		(row) => cellsOf(row),
	);

describe('what Claude says it has in the background', () => {
	// tests
	test('it is found under its box, where it is written', () => {
		const from = UNDER.indexOf('1 shell');

		expect(jobsSaidOn(screen(UNDER), 4)).toStrictEqual({
			from,
			text: '1 shell',
			to: from + 7,
		});
		expect(jobsSaidOn(screen('  😀 on · 12 shells'), 4)).toStrictEqual({
			from: 10,
			text: '12 shells',
			to: 19,
		});
	});

	test('the same words anywhere else are not it', () => {
		expect(jobsSaidOn(screen(UNDER), 0)).toBeUndefined();
		expect(jobsSaidOn(screen('  1 shell still'), 4)).toBeUndefined();
		expect(jobsSaidOn([cellsOf('· 1 shell')], 0)).toBeUndefined();
	});
});
