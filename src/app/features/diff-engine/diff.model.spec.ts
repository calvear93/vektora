import { describe, expect, test } from 'vitest';
import { countLines, type Diff, diffText, pairRows } from './diff.model.ts';
import { cutLines } from './lines.model.ts';
import { keepEnds, takeRows } from './take.model.ts';
import { diffLetters, likeness } from './words.model.ts';

/** Numbers that look random and are the same each time. */
const seeded = (seed: number) => {
	let state = seed;

	return (under: number) => {
		state =
			Math.imul(state ^ (state >>> 15), 0x2c_1b_3c_6d) + 0x9e_37_79_b9;

		return ((state ^ (state >>> 13)) >>> 0) % under;
	};
};

/** A text of few different lines, and the same one after some edits. */
const pairOf = (seed: number) => {
	const next = seeded(seed);
	const line = () => ['', 'a', 'b', '\tc', '}', 'one two', 'x = 1'][next(7)];
	const before = Array.from({ length: next(30) }, line);
	const after = [...before];

	for (let edits = next(8); edits > 0; edits--) {
		const at = next(after.length + 1);

		if (next(2)) after.splice(at, next(4));
		else after.splice(at, 0, ...Array.from({ length: next(4) }, line));
	}

	return [before.join('\n'), after.join('\n')] as const;
};

const shape = ({ blocks }: Diff) =>
	blocks.map(({ fromA, fromB, toA, toB }) => [fromA, toA, fromB, toB]);

describe('comparing two texts', () => {
	test('what is said to differ makes one from the other, whatever they are', () => {
		for (let seed = 1; seed <= 3000; seed++) {
			const [before, after] = pairOf(seed);
			const diff = diffText(before, after);
			let [a, b] = [0, 0];

			for (const { fromA, fromB, rows, toA, toB } of [
				...diff.blocks,
				{
					fromA: diff.a.texts.length,
					fromB: diff.b.texts.length,
					rows: [],
					toA: 0,
					toB: 0,
				},
			]) {
				// what is between two parts is the same in both, line by line
				expect(diff.a.texts.slice(a, fromA)).toStrictEqual(
					diff.b.texts.slice(b, fromB),
				);
				expect(rows.flatMap(({ a: one }) => one ?? [])).toStrictEqual(
					Array.from(
						{ length: rows.length && toA - fromA },
						(_, at) => fromA + at,
					),
				);
				expect(rows.flatMap(({ b: one }) => one ?? [])).toStrictEqual(
					Array.from(
						{ length: rows.length && toB - fromB },
						(_, at) => fromB + at,
					),
				);
				[a, b] = [toA, toB];
			}
			expect(takeRows(diff, 'b', () => true)).toBe(after);
			expect(takeRows(diff, 'b', () => false)).toBe(before);
			expect(takeRows(diff, 'a', () => true)).toBe(before);
			expect(takeRows(diff, 'a', () => false)).toBe(after);
		}
	});

	test('the break at the end is a line like any other', () => {
		expect(shape(diffText('a', 'a\n'))).toStrictEqual([[1, 1, 1, 2]]);
		expect(takeRows(diffText('a', 'a\n'), 'b', () => true)).toBe('a\n');
		expect(takeRows(diffText('a\n', 'a'), 'b', () => true)).toBe('a');
	});

	test('a function that was added is told whole, and not from the brace before', () => {
		const one = 'one() {\n\tgo();\n}\n';
		const other = 'two() {\n\tgo();\n}\n';

		expect(
			shape(diffText(`${one}\nend();\n`, `${one}\n${other}\nend();\n`)),
		).toStrictEqual([[4, 4, 4, 8]]);
	});

	test('a line that changed is put beside the one it was', () => {
		const rows = pairRows(
			['const a = first(one);', 'const b = 2;'],
			['// said', 'const a = first(one, two);', 'const b = 2 + a;'],
			{ fromA: 0, fromB: 0, toA: 2, toB: 3 },
		);

		expect(rows).toStrictEqual([{ b: 0 }, { a: 0, b: 1 }, { a: 1, b: 2 }]);
	});

	test('spaces are not a change when they are asked not to be', () => {
		const [before, after] = ['if (a) {\nb\n', 'if  (a) {  \n\tb\n'];

		expect(diffText(before, after).blocks).toHaveLength(1);
		expect(
			diffText(before, after, { ignoreSpaces: 'all' }).blocks,
		).toHaveLength(0);
		expect(
			diffText('a \nb', 'a\n b', { ignoreSpaces: 'trailing' }).blocks,
		).toHaveLength(1);
		expect(
			countLines(diffText('a\nb', 'a\n\n\nb', { ignoreEmpty: true })),
		).toStrictEqual({ added: 0, removed: 0 });
	});

	test('what only changed its line breaks says so', () => {
		const diff = diffText('a\r\nb\r\n', 'a\nb\n');

		expect(diff.blocks).toHaveLength(0);
		expect(diff.hasOnlyEnds).toBe(true);
		expect(diffText('a\n', 'a\n').hasOnlyEnds).toBe(false);
	});

	test('what was moved is told, not said to be new', () => {
		const block =
			'export const total = (list) =>\n\tlist.reduce((sum, one) => sum + one, 0);';
		const rest = Array.from({ length: 8 }, (_, at) => `line ${at};`).join(
			'\n',
		);
		const { moved } = diffText(`${block}\n${rest}`, `${rest}\n${block}`);

		expect(moved).toStrictEqual([{ fromA: 0, fromB: 8, size: 2 }]);
		expect(diffText(rest, `${rest}\n${block}`).moved).toStrictEqual([]);
	});

	test('its lines are counted', () => {
		expect(countLines(diffText('a\nb\nc', 'a\nx\ny\nc'))).toStrictEqual({
			added: 2,
			removed: 1,
		});
	});

	test('a long text that was all written again does not take long', () => {
		const text = (word: string) =>
			Array.from({ length: 20_000 }, (_, at) => `${word} ${at}`).join(
				'\n',
			);
		const start = performance.now();

		expect(diffText(text('a'), text('b')).blocks).toHaveLength(1);
		expect(performance.now() - start).toBeLessThan(2000);
	});
});

describe('taking some of the changes', () => {
	const before = 'one\ntwo\nthree\nfour';
	const after = 'one\n2\nthree\nand a half\nfour';

	test('a part, or a line of it', () => {
		const diff = diffText(before, after);

		expect(takeRows(diff, 'b', (_, block) => block === 0)).toBe(
			'one\n2\nthree\nfour',
		);
		expect(takeRows(diff, 'a', (_, block) => block === 1)).toBe(
			'one\n2\nthree\nfour',
		);
		expect(
			takeRows(diffText('a', 'a\nb\nc'), 'b', ({ b }) => b === 2),
		).toBe('a\nc');
	});

	test('the lines that come in take the breaks of the text they go to', () => {
		const diff = diffText('a\r\nb\r\n', 'a\nx\nb\n');

		expect(takeRows(diff, 'b', () => true)).toBe('a\r\nx\r\nb\r\n');
	});

	test('what is edited keeps the breaks the file had', () => {
		expect(keepEnds('a\nx\nb\n', 'a\r\nb\r\n', diffText)).toBe(
			'a\r\nx\r\nb\r\n',
		);
		expect(keepEnds('a\nb\nc\nx\n', 'a\r\nb\nc\n', diffText)).toBe(
			'a\r\nb\nc\nx\n',
		);
		expect(keepEnds('a\nx', 'a', diffText)).toBe('a\nx');
	});

	test('a text is cut in its lines', () => {
		expect(cutLines('a\r\n\nb')).toStrictEqual({
			ends: ['\r\n', '\n', ''],
			texts: ['a', '', 'b'],
		});
	});
});

describe('what differs inside a line', () => {
	const told = (one: string, other: string) =>
		diffLetters(one, other).map(({ fromA, fromB, toA, toB }) => [
			one.slice(fromA, toA),
			other.slice(fromB, toB),
		]);

	test('it is told by words, and by letters inside a long one', () => {
		expect(
			told('const a = first(one);', 'const a = second(one);'),
		).toStrictEqual([['first', 'second']]);
		expect(told('useAgentLook()', 'useAgentLooks()')).toStrictEqual([
			['', 's'],
		]);
		expect(told('f(a, b)', 'f(a, b, c)')).toStrictEqual([['', ', c']]);
		expect(told('a b c', 'x y z')).toStrictEqual([['a b c', 'x y z']]);
		expect(told('same', 'same')).toStrictEqual([]);
	});

	test('two lines are alike by what they say', () => {
		expect(likeness('const a = 1;', 'const a = 2;')).toBeGreaterThan(0.6);
		expect(likeness('return total;', 'import x from "y";')).toBe(0);
		expect(likeness('}', '}')).toBe(1);
		expect(likeness('', '')).toBe(1);
	});
});

test.each([
	['', 'a\nb\n', { added: 2, removed: 0 }],
	['', 'a\nb', { added: 2, removed: 0 }],
	['a\nb\n', '', { added: 0, removed: 2 }],
	['a\n', 'a\nb\n', { added: 1, removed: 0 }],
	['', '', { added: 0, removed: 0 }],
])('the lines of %j to %j are counted as git does', (before, after, counts) => {
	expect(countLines(diffText(before, after))).toStrictEqual(counts);
});
