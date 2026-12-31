import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createBrowserConfig } from '../../../ipc/ipc.browser.ts';
import {
	EDITOR_LOOK,
	followLook,
	lookVariables,
	wearEditorLook,
} from './editor-look.ts';

const { editor } = createBrowserConfig();

afterEach(() => {
	document.documentElement.removeAttribute('style');
});

describe('how the code looks', () => {
	test('is, to begin with, as it always was', () => {
		expect(editor).toMatchObject(EDITOR_LOOK);
		expect(lookVariables(editor, 'Fira Code')).toMatchObject({
			'--code-line-height': '1.6',
			'--code-size': '13.5px',
			'--viewer-font': 'Fira Code',
		});
	});

	test('stays within what can be read, whatever the file says', () => {
		const look = lookVariables(
			{
				...editor,
				cursorBlink: 'other',
				fontSize: 900,
				lineHeight: 0,
				paddingTop: Number.NaN,
			},
			'',
		);

		expect(look).toMatchObject({
			'--code-blink': 'steps(1)',
			'--code-line-height': '1',
			'--code-padding-top': '12px',
			'--code-size': '40px',
			'--viewer-font': '',
		});
	});

	test('is put on the page, and told to the editors that are open', () => {
		const view = new EditorView({
			state: EditorState.create({ extensions: [followLook] }),
		});
		const measure = vi.spyOn(view, 'dispatch');
		const { style } = document.documentElement;

		wearEditorLook({ ...editor, activeLine: false, fontSize: 16 }, 'Mono');
		expect(style.getPropertyValue('--code-size')).toBe('16px');
		expect(style.getPropertyValue('--code-active-line')).toBe(
			'transparent',
		);
		expect(measure).toHaveBeenCalled();

		view.destroy();
		measure.mockClear();
		wearEditorLook(editor, 'Mono');
		expect(measure).not.toHaveBeenCalled();
		expect(style.getPropertyValue('--code-active-line')).toBe('');
	});
});
