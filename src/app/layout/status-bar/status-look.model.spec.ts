import { describe, expect, test } from 'vitest';
import { readStatusLook } from './status-look.model.ts';

describe('readStatusLook', () => {
	// tests
	test('is as it comes until the settings say otherwise', () => {
		const usual = {
			claude: 'problem',
			folder: false,
			memory: 'together',
			zoom: 'always',
		};

		expect(readStatusLook(undefined)).toStrictEqual(usual);
		expect(
			readStatusLook({ claude: 'x', memory: 'x', zoom: 'x' }),
		).toStrictEqual(usual);
	});

	test('takes what the person chose', () => {
		const chosen = {
			claude: 'always',
			folder: true,
			memory: 'apart',
			zoom: 'changed',
		};

		expect(readStatusLook(chosen)).toStrictEqual(chosen);
	});
});
