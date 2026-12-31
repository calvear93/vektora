import { describe, expect, test } from 'vitest';
import { clipboardText } from './osc-clipboard.model.ts';

describe('osc-clipboard.model', () => {
	// tests
	test('the text a program copies is read, accents too', () => {
		expect(clipboardText('c;YXVkZSBDb2RlIHYyLjEu')).toBe('aude Code v2.1.');
		expect(clipboardText('c;w7FhbmTDug==')).toBe('ñandú');
		expect(clipboardText(';aG9sYQ==')).toBe('hola');
	});

	test.each([
		['asking what the clipboard has', 'c;?'],
		['nothing to copy', 'c;'],
		['no clipboard named', 'aG9sYQ=='],
		['what is not base64', 'c;*'],
		['what is not a text', 'c;/w=='],
		['too much of it', `c;${'A'.repeat(1_400_004)}`],
	])('%s copies nothing', (_name, data) => {
		expect(clipboardText(data)).toBeUndefined();
	});
});
