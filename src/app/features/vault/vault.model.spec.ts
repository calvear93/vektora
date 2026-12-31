import { expect, test } from 'vitest';
import { repositoryOf, wordsProblem } from './vault.model.ts';

test('a folder is a repository of its own, inside another, or none', () => {
	expect(repositoryOf('D:\\Vault\\mine', null)).toBe('none');
	expect(repositoryOf('D:\\Vault\\mine\\', 'd:/vault/mine')).toBe('own');
	expect(repositoryOf('~/vault', '~/vault')).toBe('own');
	// its changes would be told with the ones of the whole repository
	expect(repositoryOf('D:\\Work\\repo\\settings', 'D:/Work/repo')).toBe(
		'elsewhere',
	);
});

test('the words that seal are long enough, and written twice the same', () => {
	expect(wordsProblem('short', 'short')).toBe('short');
	expect(wordsProblem('correct horse battery', 'correct horse')).toBe(
		'different',
	);
	expect(
		wordsProblem('correct horse battery', 'correct horse battery'),
	).toBeUndefined();
	// counted in letters, not in bytes
	expect(wordsProblem('ñandú ñandú', 'ñandú ñandú')).toBe('short');
});
