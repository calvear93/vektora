import { describe, expect, test } from 'vitest';
import { environmentTone } from './environment.model.ts';

describe('colour of an environment', () => {
	test('it warns of the one people use', () => {
		expect(environmentTone('prod')).toBe('danger');
		expect(environmentTone('api-PROD')).toBe('danger');
		expect(environmentTone('qa')).toBe('warning');
		expect(environmentTone('dev 2')).toBe('success');
	});

	test('a name that only contains one of them says nothing', () => {
		expect(environmentTone('products')).toBe('info');
		expect(environmentTone('')).toBe('neutral');
	});
});
