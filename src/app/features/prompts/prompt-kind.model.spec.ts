import { describe, expect, test } from 'vitest';
import {
	kindOf,
	promptKind,
	promptTitle,
	promptWords,
} from './prompt-kind.model.ts';

const REPORT = [
	'<agent-message from="a6e2506c087bb5146">',
	'[Subagent hand-back] The text below is the final report. The report follows:',
	'  **Two** uses of `find` are left.',
	'  ',
	'  - one.ts',
	'    - nested',
	'</agent-message>',
].join('\n');

describe('what a message is', () => {
	test('what Claude said is its own, however it begins', () => {
		expect(kindOf({ isReply: true, text: '/usr is full' })).toBe('claude');
		expect(kindOf({ text: '/compact' })).toBe('command');
		expect(promptTitle('\n**Done**: `a`', true)).toBe('Done: a');
	});

	// tests
	test.each([
		['fix the login', 'person'],
		['/home/me/notes.md says otherwise', 'person'],
		['!! this is urgent', 'person'],
		[
			'<pasted_content id="1">\nan error\n</pasted_content id="1">',
			'person',
		],
		['/code-review high', 'command'],
		['/plugin:skill', 'command'],
		['!git status', 'command'],
		[REPORT, 'agent'],
		['<task-notification>\nx', 'system'],
		['[Request interrupted by user]', 'system'],
	] as const)('%j is told by how it begins', (text, kind) => {
		expect(promptKind(text)).toBe(kind);
	});

	test('a report is read without what wraps it', () => {
		expect(promptWords(REPORT)).toBe(
			'**Two** uses of `find` are left.\n\n- one.ts\n  - nested',
		);
		expect(promptTitle(REPORT)).toBe('Two uses of find are left.');
	});

	test('what was pasted is read without its tags', () => {
		const text =
			'look:\n<pasted_content id="1">\nan error\n</pasted_content id="1">';

		expect(promptWords(text)).toBe('look:\nan error');
		expect(promptTitle(text)).toBe('look:');
	});
});
