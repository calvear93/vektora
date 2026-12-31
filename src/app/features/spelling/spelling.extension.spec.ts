import { javascript } from '@codemirror/lang-javascript';
import { markdown } from '@codemirror/lang-markdown';
import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ipc } from '../../ipc/ipc.ts';
import { spellingItems } from './spelling-menu.ts';
import {
	nextWrong,
	saidIn,
	spellingMarks,
	wrongAt,
} from './spelling.extension.ts';
import { type Spelling } from './spelling.store.ts';

const spellingOf = (right: readonly string[] = []): Spelling => ({
	folder: '',
	languages: ['es', 'en'],
	path: 'a',
	right: new Set(right),
});

const said = (doc: string, grammar: Extension, isCode: boolean) => {
	const state = EditorState.create({ doc, extensions: grammar });

	ensureSyntaxTree(state, doc.length, 1000);

	// a state has the tree it was made with, half done when the computer is busy: the next
	// one takes the whole one
	return saidIn(state.update({}).state, isCode, { from: 0, to: doc.length }).map(
		({ from, to }) => doc.slice(from, to),
	);
};

describe(saidIn, () => {
	test('of code, the comments and the texts, without the code in them', () => {
		expect(
			said(
				'const paziente = "hola\\n vos"; // una nota\n`va ${paziente} bien`',
				javascript(),
				true,
			),
		).toStrictEqual(['"hola', ' vos"', '// una nota', '`va ', ' bien`']);
	});

	test('of prose, all but the code and the links', () => {
		expect(
			said(
				'Un `camion` y [esto](https://a.b)\n\n```js\ncamion\n```\n\nfin',
				markdown(),
				false,
			).join('|'),
		).not.toMatch(/camion|https/u);
	});
});

describe(spellingMarks, () => {
	let view: EditorView;
	const open = (doc: string, spelling = spellingOf()) => {
		const onOffer = vi.fn();

		view = new EditorView({
			parent: document.body,
			state: EditorState.create({
				doc,
				extensions: spellingMarks({
					isCode: false,
					onOffer,
					spelling,
				}),
			}),
		});

		return onOffer;
	};
	const marked = () =>
		[...view.dom.querySelectorAll('.cm-misspelled')].map(
			(mark) => mark.textContent,
		);

	afterEach(() => {
		view.destroy();
		vi.restoreAllMocks();
	});

	test('marks what is wrong, and not what the person says is right', async () => {
		open('El camion del paziente', spellingOf(['paziente']));

		await vi.waitFor(() => expect(marked()).toStrictEqual(['camion']));

		expect(wrongAt(view, 5)?.word).toBe('camion');
		expect(wrongAt(view, 0)).toBeUndefined();
	});

	test('a word is not wrong while it is being written', async () => {
		open('El ospital ');
		await vi.waitFor(() => expect(marked()).toStrictEqual(['ospital']));

		view.dispatch({ selection: { anchor: 11 } });
		view.dispatch({
			changes: { from: 11, insert: 'camion' },
			selection: { anchor: 17 },
			userEvent: 'input.type',
		});

		expect(marked()).toStrictEqual(['ospital']);

		await vi.waitFor(
			() => expect(marked()).toStrictEqual(['ospital', 'camion']),
			{ timeout: 3000 },
		);
	});

	test('the same words are asked for once', async () => {
		const check = vi.spyOn(ipc().spelling, 'check');

		open('recieve atencion recieve');
		await vi.waitFor(() =>
			expect(marked()).toStrictEqual(['recieve', 'atencion', 'recieve']),
		);

		view.dispatch({ changes: { from: 0, insert: 'recieve ' } });
		await vi.waitFor(() => expect(marked()).toHaveLength(4));

		expect(check).toHaveBeenCalledExactlyOnceWith(
			['recieve', 'atencion'],
			['es', 'en'],
		);
		// the one at the cursor, and round again after the last
		view.dispatch({ selection: { anchor: 9 } });

		expect(nextWrong(view)?.from).toBe(8);
	});
});

test('the menu offers what fits: the project only in one, ignoring only in a file', () => {
	const labels = (change: object) =>
		spellingItems({
			isFile: true,
			onReplace: () => undefined,
			spelling: { ...spellingOf(), folder: 'C:/p' },
			suggestions: ['camión'],
			word: { from: 0, to: 6, word: 'camion' },
			texts: {
				spelling: {
					add: (word: string) => `add ${word}`,
					addProject: 'project',
					ignore: 'ignore',
					look: 'look',
					none: 'none',
				} as never,
			},
			...change,
		}).flatMap((item) => ('label' in item ? [item.label] : []));

	expect(labels({})).toStrictEqual([
		'camión',
		'add camion',
		'project',
		'ignore',
	]);
	expect(labels({ suggestions: [] })[0]).toBe('none');
	expect(labels({ onLook: () => undefined, suggestions: undefined })[0]).toBe(
		'look',
	);
	expect(
		labels({ isFile: false, onReplace: undefined, spelling: spellingOf() }),
	).toStrictEqual(['add camion']);
});
