import mermaid from 'mermaid';
import { describe, expect, test } from 'vitest';
import { mermaidProblem, STARTER_IDS, STARTERS } from './mermaid.model.ts';

describe('mermaidProblem', () => {
	test('says why and where, as Mermaid tells it', async () => {
		const text = 'flowchart TD\n A-->B\n B--[';
		const error: unknown = await mermaid.parse(text).then(
			() => undefined,
			(thrown: unknown) => thrown,
		);
		const { from, line, message, to } = mermaidProblem(error, text);

		expect(line).toBe(3);
		expect(text.slice(from, to)).toBe('--');
		expect(message).toMatch(/^Unclosed edge label/u);
	});

	test('an error that does not say where is of the first line', () => {
		expect(mermaidProblem(new Error('no\nmore'), 'abc')).toStrictEqual({
			from: 0,
			line: 1,
			message: 'no',
			to: 0,
		});
	});
});

test.each(STARTER_IDS)('the starter %s can be read', async (id) => {
	await expect(mermaid.parse(STARTERS[id])).resolves.toBeTruthy();
});
