import { describe, expect, test } from 'vitest';
import { copyName } from './collection-actions.hook.ts';

const copyOf = (name: string) => `${name} (copy)`;

describe('the name of a copy', () => {
	test('the mark goes before the extension', () => {
		expect(copyName('users.http', copyOf, 1)).toBe('users (copy).http');
	});

	test('a folder, with no extension, has it at its end', () => {
		expect(copyName('billing', copyOf, 1)).toBe('billing (copy)');
	});

	test('a name that is taken gets a number', () => {
		expect(copyName('users.http', copyOf, 3)).toBe('users (copy 3).http');
	});
});
