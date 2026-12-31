import { javascript } from '@codemirror/lang-javascript';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { describe, expect, test } from 'vitest';
import { APP_TEXTS_EN } from '../../i18n/en.ts';
import { APP_TEXTS_ES } from '../../i18n/es.ts';
import { explainRegex } from './regex.explain.ts';
import { regexAt } from './regex.literal.ts';
import { paintMatches, paintRegex } from './regex.paint.ts';
import { parseRegex } from './regex.parse.ts';
import { runRegex } from './regex.run.ts';
import { REGEX_SAMPLES } from './regex.samples.ts';
import { slowParts } from './regex.slow.ts';

describe(explainRegex, () => {
	const pattern = String.raw`^(?<n>ab[^c-e\d]{2,}?)?(?:x|)\b`;
	const told = (texts: { regex: typeof APP_TEXTS_EN.regex }) =>
		explainRegex(
			parseRegex(pattern, 'javascript').root,
			texts.regex.parts,
		).map(
			({ depth, from, text, to }) =>
				`${'  '.repeat(depth)}${pattern.slice(from, to)} → ${text}`,
		);

	test('says each part, as deep as it is', () => {
		expect(told(APP_TEXTS_EN)).toStrictEqual([
			'^ → the start',
			String.raw`(?<n>ab[^c-e\d]{2,}?)? → group 1, kept as “n”, if it is there:`,
			'  ab → the text «ab»',
			String.raw`  [^c-e\d]{2,}? → a character that is not c to e, a digit, 2 or more times, as few as it can`,
			'(?:x|) → a group, not kept:',
			'  x| → one of these:',
			'    x → «x»',
			'    | → or',
			'     → nothing',
			String.raw`\b → the edge of a word`,
		]);
	});

	test('and in Spanish too', () => {
		expect(told(APP_TEXTS_ES)).toContain('  ab → el texto «ab»');
	});
});

describe('the examples', () => {
	test.each(REGEX_SAMPLES)('$id is right and finds something', (sample) => {
		for (const engine of ['javascript', 'icu'] as const) {
			const parsed = parseRegex(sample.pattern, engine, sample.flags);

			expect(parsed.errors).toStrictEqual([]);
			expect(
				slowParts(parsed.root).filter(({ kind }) => kind === 'nested'),
			).toStrictEqual([]);
		}

		const answer = runRegex({ ...sample, cases: [] });

		expect(answer).toMatchObject({ kind: 'done' });
		expect(answer.kind === 'done' && answer.matches.length).toBeGreaterThan(
			0,
		);
	});
});

describe('what is drawn', () => {
	test('the signs of a group have the colour of what it took', () => {
		const pattern = '(a)|(b)';
		const marks = paintRegex(parseRegex(pattern, 'javascript'), String);
		const answer = runRegex({ cases: [], flags: 'g', pattern, text: 'ab' });

		expect(
			marks
				.filter(({ kind }) => kind === 'group-1')
				.map(({ from, to }) => [from, to]),
		).toStrictEqual([
			[4, 5],
			[6, 7],
		]);
		expect(
			paintMatches(answer.kind === 'done' ? answer.matches : []),
		).toStrictEqual([
			{ from: 0, kind: 'match', to: 1 },
			{ from: 0, kind: 'group-0', to: 1 },
			{ from: 1, kind: 'match-other', to: 2 },
			{ from: 1, kind: 'group-1', to: 2 },
		]);
	});
});

describe(regexAt, () => {
	/** A code with its cursor, or what is chosen, between bars. */
	const at = (marked: string, language = 'javascript') => {
		const [before, chosen, after] = marked.split('¦');
		const doc = `${before}${chosen}${after ?? ''}`;
		const isCursor = after === undefined;
		const state = EditorState.create({
			doc,
			extensions: javascript(),
			selection: {
				anchor: before.length,
				head: before.length + (isCursor ? 0 : chosen.length),
			},
		});

		ensureSyntaxTree(state, doc.length, 1000);

		return regexAt(state, language);
	};

	test('takes the one the cursor is in, with its options', () => {
		expect(at(String.raw`const a = /b\/¦[c]/gi;`)).toStrictEqual({
			engine: 'javascript',
			flags: 'gi',
			pattern: 'b/[c]',
		});
		expect(at(String.raw`f('a\\d¦')`)).toMatchObject({
			pattern: String.raw`a\d`,
		});
		expect(at('const ¦a = 1')).toBeUndefined();
	});

	test('takes what is chosen, as the language writes it', () => {
		expect(at('¦"a""\\d"¦', 'objectscript')).toStrictEqual({
			engine: 'icu',
			pattern: String.raw`a"\d`,
		});
		expect(at('x ¦a+b¦ y')).toMatchObject({ pattern: 'a+b' });
	});
});
