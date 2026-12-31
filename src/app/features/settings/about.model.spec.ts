import { expect, test } from 'vitest';
import { detailsOf } from './about.model.ts';

test('the details say what is known, a line for each', () => {
	expect(
		detailsOf([
			['Vektora', '0.1.0 (abc1234)'],
			['Claude Code', ''],
			['WebView2', '143.0'],
		]),
	).toBe('Vektora: 0.1.0 (abc1234)\nWebView2: 143.0');
});
