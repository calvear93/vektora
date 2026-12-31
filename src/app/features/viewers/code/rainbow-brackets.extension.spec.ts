import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, describe, expect, test } from 'vitest';
import { loadLanguage } from '../language.model.ts';
import {
	BRACKET_COLOURS,
	levelBrackets,
	rainbowBrackets,
} from './rainbow-brackets.extension.ts';

const levels = (text: string, notCode: readonly number[] = []) =>
	levelBrackets(text, (at) => !notCode.includes(at)).map(
		({ at, level }) => `${text[at]}${level}`,
	);

let view: EditorView | undefined;

/** An editor with a text of a language, and the brackets it coloured by their class. */
const coloured = async (doc: string, language = 'typescript') => {
	view = new EditorView({
		parent: document.body,
		state: EditorState.create({
			doc,
			extensions: [await loadLanguage(language), rainbowBrackets],
		}),
	});

	return [
		...view.contentDOM.querySelectorAll<HTMLElement>(
			'[class*="cm-rainbow-"]',
		),
	].map((mark) => `${mark.textContent}${mark.className.at(-1)}`);
};

afterEach(() => {
	view?.destroy();
	view = undefined;
});

describe('the brackets of a text, by their level', () => {
	test('one that closes has the level of the one it closes', () => {
		expect(levels('a(b[c]{d})')).toStrictEqual([
			'(0',
			'[1',
			']1',
			'{1',
			'}1',
			')0',
		]);
		expect(levels('((()))')).toStrictEqual([
			'(0',
			'(1',
			'(2',
			')2',
			')1',
			')0',
		]);
	});

	test('one that closes nothing has no level, and moves no other', () => {
		expect(levels('a) (b] c)')).toStrictEqual(['(0', ')0']);
		expect(levels('}{')).toStrictEqual(['{0']);
	});

	test('one that is not code is not counted', () => {
		// the `(` at 2 is inside a string
		expect(levels('f("(", [1])', [3])).toStrictEqual([
			'(0',
			'[1',
			']1',
			')0',
		]);
	});
});

describe('the brackets of an editor', () => {
	test('are coloured in turn, with the colours the theme gives to code', async () => {
		expect(await coloured('f([{ a: (1) }]);\n')).toStrictEqual([
			'(0',
			'[1',
			'{2',
			'(3',
			')3',
			'}2',
			']1',
			')0',
		]);
		expect(new Set(BRACKET_COLOURS).size).toBe(BRACKET_COLOURS.length);
	});

	test('after the last colour comes the first again', async () => {
		const marks = await coloured(`${'('.repeat(7)}${')'.repeat(7)}\n`);

		expect(marks.slice(0, 7)).toStrictEqual([
			'(0',
			'(1',
			'(2',
			'(3',
			'(4',
			'(0',
			'(1',
		]);
	});

	test('the ones in a string, in a comment or in a regular expression are left', async () => {
		expect(
			await coloured('call("(", /[)]/); // (x)\n/* { */ run();\n'),
		).toStrictEqual(['(0', ')0', '(0', ')0']);
	});

	test('a grammar that reads by lines tells its strings and comments too', async () => {
		expect(
			await coloured('\tset x = $piece("(", y(1)) ; (\n', 'objectscript'),
		).toStrictEqual(['(0', '(1', ')1', ')0']);
	});

	test('what is typed is coloured as it is written', async () => {
		await coloured('f(1);\n');
		view!.dispatch({ changes: { from: 2, insert: '[' } });
		view!.dispatch({ changes: { from: 4, insert: ']' } });

		expect(
			[
				...view!.contentDOM.querySelectorAll('[class*="cm-rainbow-"]'),
			].map((mark) => `${mark.textContent}${mark.className.at(-1)}`),
		).toStrictEqual(['(0', '[1', ']1', ')0']);
	});
});
