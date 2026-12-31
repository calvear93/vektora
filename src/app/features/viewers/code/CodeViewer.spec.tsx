/* eslint-disable testing-library/no-node-access, testing-library/no-container -- the editor is reached through its element, not through a role */
import { act, cleanup, render } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createBrowserConfig } from '../../../ipc/ipc.browser.ts';
import { configAtom } from '../../../store/config.store.ts';
import { CodeViewer, type CodeViewerProps, editorOf } from './CodeViewer.tsx';

const show = (props: Partial<CodeViewerProps> = {}) => {
	const all: CodeViewerProps = {
		labels: { editor: 'Code of the file' },
		path: 'a.ts',
		readOnly: false,
		text: 'const a = 1;\n',
		...props,
	};
	const view = render(<CodeViewer {...all} />);
	const host = view.container.querySelector('[data-code-viewer]');
	const editor = editorOf(host)!;

	return {
		...view,
		editor,
		host,
		again: (change: Partial<CodeViewerProps>) =>
			view.rerender(<CodeViewer {...all} {...change} />),
		type: (insert: string, from = 0) =>
			editor.dispatch({
				changes: { from, insert },
				userEvent: 'input.type',
			}),
	};
};

afterEach(() => {
	cleanup();
	getDefaultStore().set(configAtom, null);
});

describe('CodeViewer', () => {
	test('shows the text of the file, named for who cannot see it', () => {
		const { editor } = show();

		expect(editor.state.doc.toString()).toBe('const a = 1;\n');
		expect(editor.contentDOM).toHaveAttribute(
			'aria-label',
			'Code of the file',
		);
		expect(editor.contentDOM).toHaveTextContent(/const a = 1;/);
	});

	test('tells what the person changes, with the whole text', () => {
		const onChange = vi.fn<(text: string) => void>();
		const { type } = show({ onChange });

		type('// hi\n');

		expect(onChange).toHaveBeenCalledExactlyOnceWith(
			'// hi\nconst a = 1;\n',
		);
	});

	test('the text it is given back does not move what the person wrote', () => {
		const onChange = vi.fn<(text: string) => void>();
		const { again, editor, type } = show({ onChange });

		type('x', 5);
		editor.dispatch({ selection: { anchor: 6 } });
		// the owner keeps the text and gives it back: it is what the editor holds
		again({ onChange, text: editor.state.doc.toString() });

		expect(editor.state.selection.main.anchor).toBe(6);
		expect(onChange).toHaveBeenCalledTimes(1);
	});

	test('a text from outside replaces the document without being told as a change', () => {
		const onChange = vi.fn<(text: string) => void>();
		const { again, editor } = show({ onChange });

		again({ onChange, text: 'let b = 2;\n' });

		expect(editor.state.doc.toString()).toBe('let b = 2;\n');
		expect(onChange).not.toHaveBeenCalled();
	});

	test('another file is another document: undoing does not bring the first back', async () => {
		const { again, editor, type } = show();
		const { undo } = await import('@codemirror/commands');

		type('x');
		again({ path: 'b.ts', text: 'other\n' });

		const shown = editorOf(document.querySelector('[data-code-viewer]'))!;

		expect(shown).toBe(editor);
		expect(shown.state.doc.toString()).toBe('other\n');
		expect(undo(shown)).toBe(false);
	});

	test('one that leaves the page and comes back is where it was left', async () => {
		const { undo } = await import('@codemirror/commands');
		const first = show({ keepAs: 'pane' });

		first.type('x');
		first.editor.dispatch({ selection: { anchor: 5 } });
		first.unmount();

		// the text is the one the person left, which the pane kept
		const back = show({ keepAs: 'pane', text: 'xconst a = 1;\n' });

		expect(back.editor.state.selection.main.head).toBe(5);
		expect(undo(back.editor)).toBe(true);
		expect(back.editor.state.doc.toString()).toBe('const a = 1;\n');
		back.unmount();

		// a file that says something else by now starts as a new one, and so does
		// another file in the same pane, or an editor nobody asked to keep
		for (const props of [
			{ keepAs: 'pane', text: 'written by an agent\n' },
			{ keepAs: 'pane', path: 'b.ts' },
			{},
		]) {
			const other = show(props);

			expect(undo(other.editor)).toBe(false);
			other.unmount();
		}
	});

	test('read only, a key that writes changes nothing; told otherwise, it does', async () => {
		const onChange = vi.fn<(text: string) => void>();
		const { again, editor } = show({ onChange, readOnly: true });
		const { insertNewlineAndIndent: insertNewline } =
			await import('@codemirror/commands');

		expect(editor.state.readOnly).toBe(true);
		expect(insertNewline(editor)).toBe(false);
		expect(editor.state.doc.toString()).toBe('const a = 1;\n');

		again({ onChange, readOnly: false });

		// the same editor: it was not made again
		expect(editorOf(document.querySelector('[data-code-viewer]'))).toBe(
			editor,
		);
		expect(insertNewline(editor)).toBe(true);
		expect(onChange).toHaveBeenCalledExactlyOnceWith('\nconst a = 1;\n');
	});

	test('long lines wrap when asked to', () => {
		const { again, editor } = show();
		const wraps = () =>
			editor.contentDOM.classList.contains('cm-lineWrapping');

		expect(wraps()).toBe(false);
		again({ wrap: true });
		expect(wraps()).toBe(true);
		again({ wrap: false });
		expect(wraps()).toBe(false);
	});

	test('what helps to read it is off until the settings ask for it, and follows them', () => {
		const store = getDefaultStore();
		const config = createBrowserConfig();
		const helped = (rainbowBrackets: boolean, indentGuides: boolean) =>
			act(() =>
				store.set(configAtom, {
					...config,
					editor: { ...config.editor, indentGuides, rainbowBrackets },
				}),
			);

		store.set(configAtom, config);

		const { editor } = show({ text: 'f(\n\t[1]\n);\n' });
		const brackets = () =>
			editor.dom.querySelectorAll('[class*="cm-rainbow-"]').length;
		const guides = () =>
			editor.dom.querySelectorAll('.cm-indent-guides').length;

		expect([brackets(), guides()]).toStrictEqual([0, 0]);

		helped(true, false);

		expect([brackets(), guides()]).toStrictEqual([4, 0]);

		helped(true, true);

		expect([brackets(), guides()]).toStrictEqual([4, 1]);

		helped(false, false);

		expect([brackets(), guides()]).toStrictEqual([0, 0]);
	});

	test('Ctrl+S asks to save and is not left to the browser', () => {
		const onSave = vi.fn<() => void>();
		const { editor } = show({ onSave });
		const key = new KeyboardEvent('keydown', {
			bubbles: true,
			cancelable: true,
			ctrlKey: true,
			key: 's',
		});

		editor.contentDOM.dispatchEvent(key);

		expect(onSave).toHaveBeenCalledTimes(1);
		expect(key.defaultPrevented).toBe(true);
	});
});
