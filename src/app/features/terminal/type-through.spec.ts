import { afterEach, describe, expect, test } from 'vitest';
import { isForTerminal, isWriting, type TypedKey } from './type-through.ts';

const key = (
	name: string,
	{
		isAltGraph = false,
		...rest
	}: Partial<TypedKey> & {
		isAltGraph?: boolean;
	} = {},
): TypedKey => ({
	altKey: false,
	ctrlKey: false,
	defaultPrevented: false,
	isComposing: false,
	key: name,
	metaKey: false,
	getModifierState: (modifier) => modifier === 'AltGraph' && isAltGraph,
	...rest,
});

const put = (html: string, at = '#at') => {
	document.body.innerHTML = html;

	return document.querySelector(at);
};

afterEach(() => {
	document.body.replaceChildren();
});

describe('what is written goes to the terminal', () => {
	test('a letter, an accent that waits, AltGr and a paste write', () => {
		expect(
			['a', 'Ñ', '7', '/', ' ', 'Dead'].map((name) =>
				isWriting(key(name)),
			),
		).toStrictEqual([true, true, true, true, true, true]);
		expect(
			isWriting(
				key('@', { altKey: true, ctrlKey: true, isAltGraph: true }),
			),
		).toBe(true);
		expect(isWriting(key('v', { ctrlKey: true }))).toBe(true);
		expect(isWriting(key('V', { metaKey: true }))).toBe(true);
	});

	test('a shortcut, an arrow or a bare modifier do not', () => {
		const others = [
			key('b', { ctrlKey: true }),
			key('v', { altKey: true, ctrlKey: true }),
			key('f', { altKey: true }),
			key('ArrowDown'),
			key('Enter'),
			key('Tab'),
			key('Shift'),
			key('F7'),
		];

		expect(others.map(isWriting)).toStrictEqual(others.map(() => false));
	});

	test('from a button, a tree, the page or a file that is only read', () => {
		expect(isForTerminal(key('a'), document.body)).toBe(true);
		expect(isForTerminal(key('a'), null)).toBe(true);
		expect(isForTerminal(key('a'), put('<button id=at></button>'))).toBe(
			true,
		);
		expect(
			isForTerminal(
				key('a'),
				put('<div role=tree><div id=at role=treeitem></div></div>'),
			),
		).toBe(true);
		expect(
			isForTerminal(
				key('a'),
				put(
					'<div data-code-viewer data-read-only><div contenteditable=true id=at></div></div>',
				),
			),
		).toBe(true);
	});

	test('what is written in, or asks something, keeps its letters', () => {
		for (const html of [
			'<input id=at>',
			'<textarea id=at></textarea>',
			'<div data-code-viewer><div contenteditable=true id=at></div></div>',
			'<div data-ask><button id=at></button></div>',
			'<div role=listbox><div id=at></div></div>',
			'<dialog open></dialog><button id=at></button>',
			'<div role=menu></div><button id=at></button>',
		])
			expect(isForTerminal(key('a'), put(html)), html).toBe(false);
	});

	test('a space presses the button that has the keyboard', () => {
		expect(isForTerminal(key(' '), put('<button id=at></button>'))).toBe(
			false,
		);
		expect(isForTerminal(key(' '), document.body)).toBe(true);
	});

	test('a key somebody took, or that is being composed, is left alone', () => {
		expect(
			isForTerminal(key('a', { defaultPrevented: true }), document.body),
		).toBe(false);
		expect(
			isForTerminal(key('a', { isComposing: true }), document.body),
		).toBe(false);
	});
});
