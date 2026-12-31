import { describe, expect, test } from 'vitest';
import { byDay, findPrompts, placeOf, soughtOf } from './prompts.model.ts';

const of = (text: string, cwd = 'C:/repo', session = 's1') => ({
	at: 1,
	cwd,
	session,
	text,
});

describe('findPrompts', () => {
	const prompts = [
		of('Corrige la sesión que vence'),
		of('add a test', 'c:\\Repo\\', 's2'),
		of('review', 'C:/other', 's3'),
	];
	const texts = (...args: [string, 'all' | 'folder' | 'session']) =>
		findPrompts(prompts, ...args, { cwd: 'C:/repo', session: 's1' }).map(
			({ text }) => text,
		);

	test('finds every word in any order, accents and case aside', () => {
		expect(texts('VENCE sesion', 'all')).toEqual([prompts[0]!.text]);
		expect(texts('sesion test', 'all')).toEqual([]);
		expect(texts(' ', 'all')).toHaveLength(3);
	});

	test('narrows to the session or to the folder, however it is written', () => {
		expect(texts('', 'session')).toEqual([prompts[0]!.text]);
		expect(texts('', 'folder')).toHaveLength(2);
	});
});

describe('byDay', () => {
	test('names each day once, before what was said in it', () => {
		const said = (at: string, text: string) => ({
			...of(text),
			at: new Date(at).getTime(),
		});
		const rows = byDay(
			[
				said('2026-05-02T10:00', 'c'),
				said('2026-05-01T18:00', 'b'),
				said('2026-05-01T09:00', 'a'),
			],
			(at) => `day ${at.getDate()}`,
		);

		expect(
			rows.map((row) => ('day' in row ? row.day : row.text)),
		).toStrictEqual(['day 2', 'c', 'day 1', 'b', 'a']);
	});
});

describe('soughtOf', () => {
	test('takes the start of the first line, up to a whole word', () => {
		expect(soughtOf('  fix it\nand more')).toBe('fix it');
		expect(
			soughtOf('the health check fails when the database is slow'),
		).toBe('the health check fails when the');
		expect(soughtOf('x'.repeat(50))).toBe('x'.repeat(32));
	});
});

describe('placeOf', () => {
	const line = (text: string, row: number) => ({
		column: 0,
		length: 3,
		row,
		text,
	});

	test('prefers the line that is marked as said, then the last one', () => {
		expect(
			placeOf([line('I will fix it', 9), line('> fix it', 4)])?.row,
		).toBe(4);
		expect(placeOf([line('a fix it', 9), line('b fix it', 4)])?.row).toBe(
			9,
		);
		expect(placeOf([])).toBeUndefined();
	});
});
