import { describe, expect, test } from 'vitest';
import { type Ask } from '../../../ipc/ipc.model.ts';
import { askKind, askLine } from '../asks/ask.model.ts';
import { corrected, linesOf, PROPOSAL, proposalOf } from './editor.model.ts';

const ask = (input: Record<string, unknown>): Ask => ({
	id: 'ask-1',
	agent: '',
	cwd: '',
	input,
	paneId: 'p1',
	since: 0,
	suggestions: [],
	tool: PROPOSAL,
});

test('reads an edit with care: another program wrote it', () => {
	expect(proposalOf(ask({ after: 3, path: 'D:/a.ts' }))).toEqual({
		after: '',
		before: '',
		path: 'D:/a.ts',
	});
	expect(askKind(ask({}))).toBe('edit');
	expect(askLine(ask({ path: 'D:/src/a.ts' }))).toBe('a.ts');
});

describe('corrected', () => {
	test('is nothing when the person changed nothing', () => {
		expect(corrected('a\nb\n', 'a\r\nb\r\n')).toBeUndefined();
		expect(corrected('a\n', 'a\n')).toBeUndefined();
	});

	test('keeps how the lines of the file end', () => {
		expect(corrected('a\nc\n', 'a\r\nb\r\n')).toBe('a\r\nc\r\n');
		expect(corrected('a\nc\n', 'a\nb\n')).toBe('a\nc\n');
	});
});

test('counts the lines that are selected', () => {
	const seen = { end: [4, 2], path: 'a', start: [2, 0], text: 'x' } as const;

	expect(linesOf({ ...seen, end: [4, 2], start: [2, 0] })).toBe(3);
	expect(linesOf({ ...seen, end: [4, 2], start: [2, 0], text: '' })).toBe(0);
});
