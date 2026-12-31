import { startCompletion } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { EditorView, runScopeHandlers } from '@codemirror/view';
import { afterEach, expect, test, vi } from 'vitest';
import { APP_TEXTS_EN } from '../../i18n/en.ts';
import { type LanguageId } from '../viewers/language.model.ts';
import { codeSuggestions, kindOf } from './suggest.extension.ts';
import { tellSuggest } from './suggest-now.ts';

const CONFIG = {
	color: true,
	editor: true,
	mentionGit: true,
	mentionOpen: true,
	mentions: true,
	mentionTables: true,
	origin: true,
	panel: true,
	snippets: true,
	style: 'jetbrains',
	words: true,
};
let view: EditorView | undefined;

/** Opens an editor with the cursor at its end, and asks what fits. */
const offered = async (
	doc: string,
	language: LanguageId,
	change: Partial<typeof CONFIG> = {},
) => {
	tellSuggest({ ...CONFIG, ...change }, APP_TEXTS_EN.suggest);
	view = new EditorView({
		parent: document.body,
		state: EditorState.create({
			doc,
			extensions: [codeSuggestions(language)],
			selection: { anchor: doc.length },
		}),
	});
	startCompletion(view);
	await new Promise((next) => {
		setTimeout(next, 150);
	});

	return [
		...document.querySelectorAll('.cm-tooltip-autocomplete .cm-completionLabel'),
	].map(({ textContent }) => textContent);
};
const escape = () =>
	runScopeHandlers(
		view!,
		new KeyboardEvent('keydown', { key: 'Escape' }),
		'editor',
	);

afterEach(() => {
	view?.destroy();
	view = undefined;
	vi.restoreAllMocks();
});

test('a language offers its words and blocks, and the text its own', async () => {
	const names = await offered('let matched = 1;\nmat', 'rust');

	expect(names).toContain('matched');
	expect(names.filter((name) => name === 'match')).toHaveLength(2);
});

test('blocks and words of the text are left out when they are off', async () => {
	const names = await offered('let matched = 1;\nmat', 'rust', {
		snippets: false,
		words: false,
	});

	expect(names).toStrictEqual(['match']);
});

test('Escape is taken only while there is a list', async () => {
	await offered('let matched = 1;\nmat', 'rust');
	expect(escape()).toBe(true);
	expect(escape()).toBe(false);
});

test('Escape goes on when nothing is shown', async () => {
	expect(await offered('zzzz', 'rust')).toStrictEqual([]);
	expect(escape()).toBe(false);
});

test('what a grammar calls a thing is a kind of the app', () => {
	expect(kindOf({ label: 'x', type: 'method' })).toBe('function');
	expect(kindOf({ kind: 'key', label: 'x', type: 'method' })).toBe('key');
	expect(kindOf({ label: 'x' })).toBe('value');
});
