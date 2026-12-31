import { describe, expect, test } from 'vitest';
import { accountProblem, folderFor, freeColor } from './accounts.model.ts';

const WORK = {
	id: 'work',
	color: 'blue',
	configDir: '~/.claude-work',
	label: 'Work',
};

describe('the accounts of Claude', () => {
	test('each has a folder of its own, proposed by its name', () => {
		expect(folderFor('Trabajo Clínico')).toBe('~/.claude-trabajo-clinico');
		expect(folderFor('  ')).toBe('');
	});

	test('two in one folder, or in the one of the main account, would be the same', () => {
		const inFolder = (configDir: string) =>
			accountProblem({ configDir, label: 'New' }, [WORK]);

		expect(inFolder('~/.claude-new')).toBeUndefined();
		expect(inFolder(String.raw`D:\Claude\new`)).toBeUndefined();
		expect(inFolder('~\\.Claude-Work\\')).toBe('taken');
		expect(inFolder('~/.claude')).toBe('taken');
		expect(inFolder(String.raw`C:\Users\ana\.claude`)).toBe('taken');
		expect(inFolder('claude-new')).toBe('folder');
		expect(inFolder('')).toBe('folder');
		expect(
			accountProblem({ configDir: '~/.claude-new', label: ' ' }, []),
		).toBe('name');
	});

	test('a new one takes a colour no other has', () => {
		expect(freeColor([WORK])).toBe('purple');
	});
});
