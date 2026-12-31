import { describe, expect, test } from 'vitest';
import { stepWords } from './error-words.ts';

describe('the words of an error', () => {
	test('a step with a code is told in the language of the app, with what the core said after', () => {
		expect(
			stepWords({
				error: 'the request could not be made: dns error',
				problem: {
					code: 'http.no_request',
					detail: 'the request could not be made: dns error',
				},
			}),
		).toMatch(
			/^The request could not be made\. .* \(the request could not be made: dns error\)$/,
		);
	});

	test('a step with no code keeps its words, and one that went well has none', () => {
		expect(stepWords({ error: 'it answered 500' })).toBe('it answered 500');
		expect(stepWords({ error: null })).toBeNull();
	});
});
