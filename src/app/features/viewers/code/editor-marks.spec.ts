import { ensureSyntaxTree } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, test } from 'vitest';
import { loadLanguage } from '../language.model.ts';
import { anchors, anchorsIn } from './anchors.extension.ts';
import { coloursIn, colorSwatches } from './color-swatches.extension.ts';

const stateOf = async (doc: string, language: string) => {
	const state = EditorState.create({
		doc,
		extensions: (await loadLanguage(language)) ?? [],
	});

	ensureSyntaxTree(state, doc.length, 5000);

	// the state keeps the tree it began with, half made on a busy computer: the next has it whole
	return state.update({}).state;
};
const colours = async (doc: string, language: string) =>
	coloursIn(
		await stateOf(doc, language),
		{ from: 0, to: doc.length },
		language,
	).map(({ colour }) => colour);

let view: EditorView | undefined;

afterEach(() => {
	view?.destroy();
	view = undefined;
});

describe('the colours a text names', () => {
	test('anywhere in styles, but the name of an element and a comment', async () => {
		await expect(
			colours(
				'#fff { color: #ABC; background: rgb(1 2 3 / 50%); } /* #def */\n.a { border: 1px solid oklch(70% 0.1 200); fill: hsla(10, 20%, 30%, 0.4) }',
				'css',
			),
		).resolves.toStrictEqual([
			'#ABC',
			'rgb(1 2 3 / 50%)',
			'oklch(70% 0.1 200)',
			'hsla(10, 20%, 30%, 0.4)',
		]);
	});

	test.each([
		['scss', '.a { color: #a1b2c3; }'],
		['less', '.a { color: #a1b2c3; }'],
		['sass', '.a\n  color: #a1b2c3\n'],
		['stylus', '.a\n  color: #a1b2c3\n'],
	])('in %s as well', async (language, doc) => {
		await expect(colours(doc, language)).resolves.toStrictEqual([
			'#a1b2c3',
		]);
	});

	test('only in the strings of a language, and not the number of an issue', async () => {
		await expect(
			colours(
				"// #aabbcc\nconst a = '#4f7cff';\nconst b = 'see #123';\nconst c = '#123';\nconst d = 'a#fff /#abc &#123;';",
				'typescript',
			),
		).resolves.toStrictEqual(['#4f7cff', '#123']);
		await expect(
			colours('{ "editor.background": "#1f1f1fcc" }', 'json'),
		).resolves.toStrictEqual(['#1f1f1fcc']);
	});

	test('in the styles of a page, and nowhere else of it', async () => {
		await expect(
			colours(
				'<style>p { color: #abcdef; }</style><p style="color: #fedcba">#aabbcc</p>',
				'html',
			),
		).resolves.toStrictEqual(['#abcdef', '#fedcba']);
	});

	test('a sample is drawn, and is not part of the text', async () => {
		view = new EditorView({
			state: EditorState.create({
				doc: '.a { color: #abcdef }',
				extensions: [
					(await loadLanguage('css')) ?? [],
					colorSwatches('css'),
				],
			}),
		});
		ensureSyntaxTree(view.state, view.state.doc.length, 5000);
		view.dispatch({ changes: { from: 0, insert: ' ' } });

		// eslint-disable-next-line testing-library/no-node-access -- it has no name: it only looks
		const [swatch] = view.dom.querySelectorAll<HTMLElement>('.cm-swatch');

		expect(swatch.style.getPropertyValue('--swatch')).toBe('#abcdef');
		expect(view.state.doc.toString()).toBe(' .a { color: #abcdef }');
	});
});

describe('the words left in the comments', () => {
	const WORDS = ['TODO', 'FIXME', 'TODO!', ' '];

	test('only those of a comment, whole, with what they say', async () => {
		const state = await stateOf(
			"// TODO: one\nconst TODO = 'FIXME no';\n/* FIXME two */\n// TODOS, todo, TODO! three\n",
			'typescript',
		);

		expect(
			anchorsIn(state, WORDS).map(({ line, said, word }) => [
				line,
				word,
				said,
			]),
		).toStrictEqual([
			[1, 'TODO', 'one'],
			[3, 'FIXME', 'two'],
			[4, 'TODO!', 'three'],
		]);
	});

	test.each([
		['python', '# TODO one\n'],
		['html', '<!-- TODO one -->\n'],
		['objectscript', '// TODO one\n'],
		['css', '/* TODO one */\n'],
	])('in %s too', async (language, doc) => {
		expect(
			anchorsIn(await stateOf(doc, language), WORDS).map(
				({ said }) => said,
			),
		).toStrictEqual(['one']);
	});

	test('with no words there is nothing to look for', async () => {
		const state = await stateOf('// TODO one\n', 'typescript');

		expect(anchorsIn(state, [])).toStrictEqual([]);
		expect(anchorsIn(state, ['', ' '])).toStrictEqual([]);
	});

	test('each stands out by what it asks for', async () => {
		view = new EditorView({
			state: EditorState.create({
				doc: '// FIXME a, TODO b\n',
				extensions: [
					(await loadLanguage('typescript')) ?? [],
					anchors(WORDS),
				],
			}),
		});
		ensureSyntaxTree(view.state, view.state.doc.length, 5000);
		view.dispatch({ changes: { from: 0, insert: '\n' } });

		expect(
			// eslint-disable-next-line testing-library/no-node-access -- they are marks of a text
			[...view.dom.querySelectorAll('.cm-anchor')].map(
				({ className, textContent }) => [textContent, className],
			),
		).toStrictEqual([
			['FIXME', 'cm-anchor cm-anchor-danger'],
			['TODO', 'cm-anchor cm-anchor-warning'],
		]);
	});
});
