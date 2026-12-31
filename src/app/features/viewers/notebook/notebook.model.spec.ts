import { describe, expect, test } from 'vitest';
import {
	cellLanguage,
	cellPath,
	clearOutputs,
	insertCell,
	kindOf,
	markdownOf,
	moveCell,
	newNotebook,
	notebookLanguage,
	readNotebook,
	removeCell,
	setKind,
	setOutputs,
	setSource,
	sourceOf,
	splitCell,
	writeNotebook,
} from './notebook.model.ts';

/** As Jupyter writes one: a space for each level, and what JavaScript would not write. */
const FILE = String.raw`{
 "cells": [
  {
   "cell_type": "markdown",
   "id": "title",
   "metadata": {},
   "source": [
    "# Visits\n",
    "\n",
    "By \u003cb\u003eday\u003c/b\u003e"
   ]
  },
  {
   "cell_type": "code",
   "execution_count": 2,
   "id": "load",
   "metadata": {
    "scale": 1.0,
    "small": 1e-07
   },
   "outputs": [
    {
     "data": {
      "text/plain": [
       "3.0"
      ]
     },
     "execution_count": 2,
     "metadata": {},
     "output_type": "execute_result"
    }
   ],
   "source": [
    "a = 1\n",
    "a + 2.0"
   ]
  }
 ],
 "metadata": {
  "kernelspec": {
   "display_name": "Python 3",
   "language": "python",
   "name": "python3"
  },
  "unknown": {
   "kept": true
  }
 },
 "nbformat": 4,
 "nbformat_minor": 5
}
`;

const texts = (notebook: ReturnType<typeof readNotebook>) =>
	notebook.cells.map(sourceOf);

describe('the file of a notebook', () => {
	test('is written back as it was read', () => {
		expect(writeNotebook(readNotebook(FILE))).toBe(FILE);
	});

	test.each([
		['in one line', JSON.stringify(JSON.parse(FILE))],
		['with tabs', JSON.stringify(JSON.parse(FILE), undefined, '\t')],
		[
			'with its cells last',
			'{\n "metadata": {},\n "nbformat": 4,\n "nbformat_minor": 4,\n "cells": []\n}',
		],
	])('is written back %s too', (_name, text) => {
		expect(writeNotebook(readNotebook(text))).toBe(text);
	});

	test('changes only where a cell does', () => {
		const changed = writeNotebook(
			setSource(readNotebook(FILE), 'load', 'a = 1\na + 3.0'),
		);

		expect(changed).toBe(FILE.replace('"a + 2.0"', '"a + 3.0"'));
	});

	test('a source in one text stays in one', () => {
		const text =
			'{"cells":[{"cell_type":"code","metadata":{},"source":"a\\nb"}],"metadata":{},"nbformat":4,"nbformat_minor":4}';

		expect(
			writeNotebook(setSource(readNotebook(text), 'at-0', 'a\nc')),
		).toBe(text.replace(String.raw`a\nb`, String.raw`a\nc`));
	});

	test('with nothing in it is a new one', () => {
		const notebook = readNotebook(' \n');

		expect(notebookLanguage(notebook)).toBe('python');
		expect(
			readNotebook(writeNotebook(notebook)).cells.map(kindOf),
		).toStrictEqual(['code']);
	});

	test.each([
		['{', 'invalid'],
		['[]', 'invalid'],
		['{"nbformat": 4}', 'invalid'],
		['{"nbformat": 3, "worksheets": []}', 'old'],
	])('%s says what is wrong', (text, fault) => {
		expect(() => readNotebook(text)).toThrow(
			expect.objectContaining({ fault }) as Error,
		);
	});

	test('two cells of one name are told apart', () => {
		const cell = '{"cell_type":"raw","id":"x","metadata":{},"source":[]}';
		const { cells } = readNotebook(
			`{"cells":[${cell},${cell}],"metadata":{},"nbformat":4}`,
		);

		expect(cells.map(({ key }) => key)).toStrictEqual(['x', 'at-1']);
	});
});

describe('the cells', () => {
	test('are put, moved and removed', () => {
		const { key, notebook } = insertCell(readNotebook(FILE), 1, 'code');
		const written = setSource(notebook, key, 'new');

		expect(texts(written).map((text) => text.slice(0, 3))).toStrictEqual([
			'# V',
			'new',
			'a =',
		]);
		expect(texts(moveCell(written, key, 1)).at(-1)).toBe('new');
		expect(moveCell(written, 'title', -1)).toBe(written);
		expect(texts(removeCell(written, key))).toStrictEqual(
			texts(readNotebook(FILE)),
		);
	});

	test('have no id where the version of the file has none', () => {
		const old = readNotebook(
			'{"cells":[],"metadata":{},"nbformat":4,"nbformat_minor":4}',
		);

		expect(
			insertCell(old, 0, 'markdown').notebook.cells[0].raw,
		).toStrictEqual({
			cell_type: 'markdown',
			metadata: {},
			source: [],
		});
	});

	test('are parted at the cursor: what it gave goes with the end', () => {
		const { notebook } = splitCell(readNotebook(FILE), 'load', 6);
		const [, first, second] = notebook.cells;

		expect([sourceOf(first), sourceOf(second)]).toStrictEqual([
			'a = 1',
			'a + 2.0',
		]);
		expect(first.raw.outputs).toStrictEqual([]);
		expect(second.raw.outputs).toHaveLength(1);
	});

	test('of another kind lose what only the old one has', () => {
		const notebook = setKind(readNotebook(FILE), 'load', 'markdown');
		const back = setKind(notebook, 'load', 'code');

		expect(Object.keys(notebook.cells[1].raw)).toStrictEqual([
			'cell_type',
			'id',
			'metadata',
			'source',
		]);
		expect(back.cells[1].raw).toMatchObject({
			execution_count: null,
			outputs: [],
		});
	});

	test('keep what running them gave, until it is cleared', () => {
		const ran = setOutputs(
			readNotebook(FILE),
			'load',
			[{ name: 'stdout', output_type: 'stream', text: ['hi'] }],
			7,
		);

		expect(writeNotebook(ran)).toContain('"execution_count": 7');
		expect(clearOutputs(ran).cells[1].raw).toMatchObject({
			execution_count: null,
			outputs: [],
		});
	});
});

describe('the language of a cell', () => {
	test.each([
		['a = 1', 'python'],
		['%%bash\nls', 'bash'],
		['%%js\nlet a', 'javascript'],
		['%%time\nrun()', 'python'],
	])('%j is %s', (source, language) => {
		const notebook = setSource(newNotebook('python'), 'x', '');
		const { key } = notebook.cells[0];
		const written = setSource(notebook, key, source);

		expect(cellLanguage(written, written.cells[0])).toBe(language);
	});

	test('chooses its grammar, as the name of a file does', () => {
		expect(cellPath('/a/b.ipynb', 'k', 'python')).toBe('/a/b.ipynb#k.py');
		expect(cellPath('/a/b.ipynb', 'k', 'brainless')).toBe(
			'/a/b.ipynb#k.txt',
		);
	});

	test('a notebook of Deno is of TypeScript', () => {
		expect(
			notebookLanguage(
				readNotebook(
					'{"cells":[],"metadata":{"kernelspec":{"name":"deno"}},"nbformat":4}',
				),
			),
		).toBe('typescript');
	});
});

test('a picture inside a cell of text takes the place of its name', () => {
	const { cells } = readNotebook(
		JSON.stringify({
			metadata: {},
			nbformat: 4,
			cells: [
				{
					attachments: { 'a.png': { 'image/png': 'AAAA' } },
					cell_type: 'markdown',
					metadata: {},
					source: [
						'![one](attachment:a.png) ![two](attachment:b.png)',
					],
				},
			],
		}),
	);

	expect(markdownOf(cells[0])).toBe(
		'![one](data:image/png;base64,AAAA) ![two](attachment:b.png)',
	);
});
