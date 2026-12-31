/* eslint-disable testing-library/no-node-access -- what an editor draws is reached through its element, not through a role */
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { act } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { type BlamePart } from '../../git/git.model.ts';
import {
	type AuthorCard,
	authorOf,
	blameAuthors,
	setBlame,
} from './blame.extension.ts';

const part = (line: number, count: number, author: string): BlamePart => ({
	author,
	count,
	hash: `${author}-hash`,
	line,
	path: 'a.ts',
	previous: null,
	previousPath: null,
	subject: `by ${author}`,
	time: line,
});
const TEXT = 'one\ntwo\nthree\n';
const BLAME = {
	parts: [part(1, 2, 'Ana Soto'), part(3, 1, 'Leo')],
	text: TEXT,
};

let view: EditorView | undefined;

const editor = (
	shown: { hasColumn: boolean; isInLine: boolean },
	onCard?: (card: AuthorCard | null) => void,
) => {
	view = new EditorView({
		parent: document.body,
		state: EditorState.create({
			doc: TEXT,
			extensions: [
				blameAuthors(
					{
						label: 'Authors',
						onCard,
						uncommitted: 'Not yet',
						when: (time) => `t${time}`,
					},
					shown,
				),
			],
		}),
	});
	view.dispatch({ effects: setBlame.of(BLAME) });

	return view;
};

const all = (selector: string) =>
	[...view!.dom.querySelectorAll(selector)].map(
		(element) => element.textContent,
	);

afterEach(() => {
	view?.destroy();
	view = undefined;
	vi.useRealTimers();
});

describe('who wrote the lines', () => {
	test('is said once for each commit, in the column', () => {
		editor({ hasColumn: true, isInLine: false });

		expect(all('.cm-author-first')).toEqual([
			'ASAna Sotoby Ana Sotot1',
			'LLeoby Leot3',
		]);
		expect(all('.cm-lineAuthor')).toEqual([]);
	});

	test('is said after the line of the cursor, and is not in the text', () => {
		const made = editor({ hasColumn: false, isInLine: true });

		expect(all('.cm-lineAuthor')).toEqual(['Ana Soto, t1 · by Ana Soto']);
		made.dispatch({ selection: { anchor: 9 } });
		expect(all('.cm-lineAuthor')).toEqual(['Leo, t3 · by Leo']);
		expect(made.state.doc.toString()).toBe(TEXT);
	});

	test('a line that is being written is of nobody yet', () => {
		const made = editor({ hasColumn: true, isInLine: true });

		made.dispatch({ changes: { from: 0, insert: 'x' } });

		expect(authorOf(made.state, 1)).toBeUndefined();
		expect(authorOf(made.state, 2)?.author).toBe('Ana Soto');
		expect(all('.cm-lineAuthor')).toEqual(['Not yet']);
		expect(all('.cm-author-new')).toEqual(['Not yet']);
	});

	test('pointing at one lights its commit, and its card opens where it rests', async () => {
		vi.useFakeTimers();

		const onCard = vi.fn<(card: AuthorCard | null) => void>();
		const made = editor({ hasColumn: true, isInLine: false }, onCard);

		made.dom
			.querySelector('.cm-author-first')!
			.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));

		expect(made.dom.querySelectorAll('.cm-sameCommit')).toHaveLength(2);
		expect(onCard).not.toHaveBeenCalled();

		await act(() => vi.advanceTimersByTimeAsync(600));

		expect(onCard.mock.lastCall?.[0]?.part.author).toBe('Ana Soto');
	});
});
