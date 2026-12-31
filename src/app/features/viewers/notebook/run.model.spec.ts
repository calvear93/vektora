import { describe, expect, test } from 'vitest';
import {
	insertCell,
	newNotebook,
	setKind,
	setOutputs,
	setSource,
} from './notebook.model.ts';
import {
	addGiven,
	asKept,
	codeMark,
	isNotebookTrusted,
	NOTHING_GIVEN,
	runnerOf,
} from './run.model.ts';

const said = (text: string, name: 'stderr' | 'stdout' = 'stdout') =>
	({ name, text, type: 'stream' }) as const;

describe('what a cell gives', () => {
	test('is one output as long as the same thing is printed', () => {
		const first = addGiven(NOTHING_GIVEN, [said('a'), said('b\n')], 3);
		const { outputs } = addGiven(
			first,
			[
				said('c\n'),
				said('no\n', 'stderr'),
				{ data: { 'text/plain': '1' }, type: 'result' },
			],
			3,
		);

		expect(outputs).toStrictEqual([
			{ name: 'stdout', output_type: 'stream', text: 'ab\nc\n' },
			{ name: 'stderr', output_type: 'stream', text: 'no\n' },
			{
				data: { 'text/plain': '1' },
				execution_count: 3,
				metadata: {},
				output_type: 'execute_result',
			},
		]);
	});

	test('is cleared at once, or when something else comes', () => {
		const some = addGiven(NOTHING_GIVEN, [said('a')], 1);

		expect(
			addGiven(some, [{ type: 'clear', wait: false }], 1).outputs,
		).toStrictEqual([]);

		const stale = addGiven(some, [{ type: 'clear', wait: true }], 1);

		expect(stale.outputs).toHaveLength(1);
		expect(addGiven(stale, [said('b')], 1).outputs).toStrictEqual([
			{ name: 'stdout', output_type: 'stream', text: 'b' },
		]);
	});

	test('is kept by its lines, and a line written over as it was left', () => {
		const { outputs } = addGiven(
			NOTHING_GIVEN,
			[
				said('10%\r100%\ndone\n'),
				{
					data: { 'image/png': 'iVBO', 'text/html': '<b>\n</b>' },
					type: 'display',
				},
			],
			1,
		);

		expect(asKept(outputs)).toStrictEqual([
			{
				name: 'stdout',
				output_type: 'stream',
				text: ['100%\n', 'done\n'],
			},
			{
				metadata: {},
				output_type: 'display_data',
				data: { 'image/png': 'iVBO', 'text/html': ['<b>\n', '</b>'] },
			},
		]);
	});
});

describe('which cells run', () => {
	test('only the languages there is a program for', () => {
		expect(runnerOf('python')).toStrictEqual({ runtime: 'python' });
		expect(runnerOf('typescript')).toStrictEqual({
			runtime: 'node',
			typescript: true,
		});
		expect(runnerOf('julia')).toBeUndefined();
	});

	test('a notebook is trusted by its code, and not by what it gave', () => {
		const empty = newNotebook('python');
		const [{ key }] = empty.cells;
		const written = setSource(empty, key, 'print(1)');
		const trusted = { '/a.ipynb': codeMark(written) ?? '' };

		expect(isNotebookTrusted({}, '/a.ipynb', empty)).toBe(true);
		expect(isNotebookTrusted({}, '/a.ipynb', written)).toBe(false);
		expect(isNotebookTrusted(trusted, '/a.ipynb', written)).toBe(true);
		expect(isNotebookTrusted(trusted, '/b.ipynb', written)).toBe(false);
		expect(
			isNotebookTrusted(
				trusted,
				'/a.ipynb',
				setOutputs(written, key, [{ output_type: 'stream' }], 1),
			),
		).toBe(true);
		expect(
			isNotebookTrusted(
				trusted,
				'/a.ipynb',
				setSource(written, key, 'print(2)'),
			),
		).toBe(false);

		// a text that is made code is code
		const { key: text, notebook } = insertCell(written, 1, 'markdown');
		const more = setSource(notebook, text, 'print(3)');

		expect(isNotebookTrusted(trusted, '/a.ipynb', more)).toBe(true);
		expect(
			isNotebookTrusted(trusted, '/a.ipynb', setKind(more, text, 'code')),
		).toBe(false);
	});
});
