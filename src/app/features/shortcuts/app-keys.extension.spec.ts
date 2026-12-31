import { defaultKeymap } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { getDefaultStore } from 'jotai';
import { afterEach, expect, test, vi } from 'vitest';
import { type Config } from '../../ipc/ipc.model.ts';
import { configAtom } from '../../store/config.store.ts';
import { appKeys } from './app-keys.extension.ts';
import { isAppKey } from './keybindings.ts';

const BINDINGS = { copy: 'mod+shift+c', quickOpen: 'mod+shift+k' };

let view: EditorView | undefined;

afterEach(() => {
	view?.destroy();
	view = undefined;
	getDefaultStore().set(configAtom, null);
});

/** An editor of two lines, with what it is made of, and a key pressed in it. */
const pressed = (extensions: Parameters<typeof keymap.of>[0] | 'app') => {
	const heard = vi.fn<(event: KeyboardEvent) => void>();

	getDefaultStore().set(configAtom, {
		keybindings: BINDINGS,
	} as Partial<Config> as Config);
	view = new EditorView({
		parent: document.body,
		state: EditorState.create({
			doc: 'one\ntwo',
			extensions: [
				...(extensions === 'app' ? [appKeys()] : []),
				keymap.of(defaultKeymap),
			],
		}),
	});
	document.addEventListener('keydown', heard, { once: true });
	view.contentDOM.dispatchEvent(
		new KeyboardEvent('keydown', {
			bubbles: true,
			cancelable: true,
			ctrlKey: true,
			key: 'K',
			keyCode: 75,
			shiftKey: true,
		}),
	);
	document.removeEventListener('keydown', heard);

	return { heard, text: view.state.doc.toString() };
};

test('a shortcut of the app is not one of the editor too', () => {
	// by itself, the editor deletes the line
	expect(pressed([]).text).toBe('two');
	view?.destroy();

	const { heard, text } = pressed('app');

	expect(text).toBe('one\ntwo');
	// and the page, where the app listens, gets the key
	expect(heard).toHaveBeenCalledOnce();
});

test('to copy and to paste are of what has the keyboard', () => {
	const key = (letter: string) =>
		new KeyboardEvent('keydown', {
			ctrlKey: true,
			key: letter,
			shiftKey: true,
		});

	expect(isAppKey(BINDINGS, key('K'))).toBe(true);
	expect(isAppKey(BINDINGS, key('C'))).toBe(false);
	expect(isAppKey(BINDINGS, key('J'))).toBe(false);
});
