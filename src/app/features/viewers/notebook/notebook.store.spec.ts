import { createStore } from 'jotai';
import { beforeEach, describe, expect, test } from 'vitest';
import { documentsAtom } from '../documents.store.ts';
import {
	insertCell,
	NotebookError,
	setOutputs,
	setSource,
	sourceOf,
} from './notebook.model.ts';
import {
	editNotebookAtom,
	notebooksAtom,
	notebookStepsAtom,
	stepNotebookAtom,
} from './notebook.store.ts';

const FILE =
	'{"cells":[{"cell_type":"code","metadata":{},"outputs":[],"source":["one"]}],"metadata":{},"nbformat":4,"nbformat_minor":4}';

describe('a notebook in a pane', () => {
	let store = createStore();

	const open = (text: string) =>
		store.set(documentsAtom, {
			pane: {
				isEditing: false,
				mode: 'preview',
				path: '/a/b.ipynb',
				saved: text,
				status: 'ready',
				text,
			},
		});
	const cells = () => {
		const notebook = store.get(notebooksAtom).pane;

		return notebook instanceof NotebookError || !notebook
			? []
			: notebook.cells;
	};
	const texts = () => cells().map(sourceOf);
	const type = (text: string) =>
		store.set(editNotebookAtom, {
			burst: 'text:at-0',
			edit: (notebook) => setSource(notebook, 'at-0', text),
			paneId: 'pane',
		});
	const add = () =>
		store.set(editNotebookAtom, {
			edit: (notebook) => insertCell(notebook, 1, 'code').notebook,
			paneId: 'pane',
		});

	// hooks
	beforeEach(() => {
		store = createStore();
		open(FILE);
	});

	// tests
	test('what is typed in a row is undone as one, and done again', () => {
		type('one t');
		type('one two');
		add();
		type('three');
		store.set(stepNotebookAtom, 'pane', 'undo');
		expect(texts()).toStrictEqual(['one two', '']);

		store.set(stepNotebookAtom, 'pane', 'undo');
		store.set(stepNotebookAtom, 'pane', 'undo');
		expect(store.get(documentsAtom).pane.text).toBe(FILE);
		expect(store.get(notebookStepsAtom).pane).toStrictEqual({
			canRedo: true,
			canUndo: false,
		});

		store.set(stepNotebookAtom, 'pane', 'redo');
		expect(texts()).toStrictEqual(['one two']);
	});

	test('what a cell gives is not undone, and stays when the rest is', () => {
		type('two');
		store.set(editNotebookAtom, {
			edit: (notebook) => setOutputs(notebook, 'at-0', [{}], 5),
			isGiven: true,
			paneId: 'pane',
		});
		store.set(stepNotebookAtom, 'pane', 'undo');

		expect(texts()).toStrictEqual(['one']);
		expect(cells()[0].raw.execution_count).toBe(5);
	});

	test('a text from somewhere else has nothing to undo', () => {
		type('two');
		open(FILE.replace('one', 'other'));

		expect(store.get(notebookStepsAtom).pane?.canUndo).toBe(false);
		store.set(stepNotebookAtom, 'pane', 'undo');
		expect(texts()).toStrictEqual(['other']);
	});

	test('an empty file is written once there is something to write', () => {
		open('');

		const [{ key }] = cells();

		store.set(editNotebookAtom, {
			edit: (notebook) => setSource(notebook, key, 'a'),
			paneId: 'pane',
		});

		expect(texts()).toStrictEqual(['a']);
		expect(store.get(documentsAtom).pane.text).toContain('"python3"');
	});
});
