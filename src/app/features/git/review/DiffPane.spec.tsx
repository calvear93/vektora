/* eslint-disable testing-library/no-node-access, testing-library/no-container -- the editor is reached through its element, not through a role */
import { UiProvider } from '#libs/ui-core';
import { EditorView } from '@codemirror/view';
import { cleanup, render, waitFor } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type GitStatus } from '../git.model.ts';
import { gitViewAtom, shownDiffAtom } from '../git.store.ts';
import { DiffPane } from './DiffPane.tsx';
import { forgetVersions } from './versions.cache.ts';

/** A repository in memory: what is staged of each file, and what each says. */
const repo = vi.hoisted(() => ({
	files: {} as Record<string, string>,
	index: {} as Record<string, string>,
	/** How long its state takes to be told, in milliseconds. */
	slow: 0,
	staged: [] as string[],
	writes: 0,
}));

const wait = vi.hoisted(
	() => (ms: number) =>
		new Promise((resolve) => {
			setTimeout(resolve, ms);
		}),
);

const statusOf = vi.hoisted(
	() => () =>
		({
			branch: 'main',
			files: ['a.txt', 'b.txt'].map((path) => ({
				conflict: null,
				originalPath: null,
				path,
				staged: null,
				unstaged: 'modified',
			})),
			head: 'x',
			root: '/r',
			untrusted: [],
		}) as unknown,
);

vi.mock('../../../ipc/ipc.ts', () => {
	const rest = (own: object) =>
		new Proxy(own, {
			get: (target, name) =>
				Reflect.get(target, name) ?? (() => Promise.resolve([])),
		});

	return {
		ipc: () =>
			rest({
				git: rest({
					stage: (_dir: string, paths: string[]) => {
						repo.staged.push(
							...paths.map((path) => repo.files[path] ?? ''),
						);

						return Promise.resolve();
					},
					status: async () => {
						await wait(repo.slow);

						return statusOf();
					},
					versions: async (_dir: string, path: string) => {
						await wait(1);

						return {
							binary: false,
							modified: repo.files[path],
							modifiedId: `file ${repo.files[path]}`,
							original: repo.index[path] ?? '',
							originalId:
								path in repo.index
									? `index ${repo.index[path]}`
									: null,
							truncated: false,
							whole: null,
						};
					},
					writePart: ({
						expected,
						path,
						text,
					}: {
						expected: string;
						path: string;
						text: string;
					}) => {
						repo.writes += 1;

						if (expected !== `file ${repo.files[path]}`)
							return Promise.resolve(null);

						repo.files[path] = text;

						return Promise.resolve(`file ${text}`);
					},
				}),
			}),
	};
});

vi.mock('../git.store.ts', async (load) => {
	const store = await load<typeof import('../git.store.ts')>();

	store.gitDirAtom.read = () => '/r';

	return store;
});

const open = async () => {
	const store = createStore();

	store.set(gitViewAtom, { dir: '/r', status: statusOf() as GitStatus });

	const go = async (path: string) => {
		store.set(shownDiffAtom, { dir: '/r', path, source: 'unstaged' });
		await wait(350);
	};
	const { container } = render(
		<Provider store={store}>
			<UiProvider>
				<DiffPane dir='/r' />
			</UiProvider>
		</Provider>,
	);

	await go('a.txt');
	await waitFor(
		() => expect(container.querySelector('.cm-editor')).toBeTruthy(),
		{ timeout: 15_000 },
	);
	await wait(60);

	const editor = () => {
		const last = [
			...container.querySelectorAll<HTMLElement>('.cm-editor'),
		].at(-1);
		const view = last && EditorView.findFromDOM(last);

		if (!view) throw new Error('there is no editor');

		return view;
	};
	const type = (from: number, insert: string) => {
		editor().dispatch({
			changes: { from, insert },
			userEvent: 'input.type',
		});

		return wait(200);
	};
	const press = async (find: () => HTMLElement | null | undefined) => {
		// with the machine busy, it may be a moment before it is there
		await waitFor(() => expect(find()).toBeTruthy(), { timeout: 5000 });
		find()!.click();
		await wait(repo.slow + 150);
	};

	return {
		container,
		go,
		type,
		leave: (at: number) =>
			press(() =>
				[
					...container.querySelectorAll<HTMLElement>(
						'[data-action=leave]',
					),
				].at(at),
			),
		save: () =>
			press(() =>
				[...container.querySelectorAll('button')].find((button) =>
					button.textContent?.includes('Ctrl+S'),
				),
			),
		says: (text: string) => container.textContent?.includes(text) ?? false,
		take: () =>
			press(() =>
				container.querySelector<HTMLElement>('[data-action=take]'),
			),
		text: () => editor().state.doc.toString(),
	};
};

describe('what is typed in a change', () => {
	beforeEach(() => {
		forgetVersions();
		Object.assign(repo, { slow: 0, staged: [], writes: 0 });
	});
	afterEach(cleanup);

	test('is there after going to another file, and what is left out is what is seen', async () => {
		repo.index = { 'a.txt': 'one\ntwo\nthree\nfour\n', 'b.txt': 'q\n' };
		repo.files = { 'a.txt': 'one\ntwo\nthree\nFOUR\n', 'b.txt': 'Q\n' };

		const pane = await open();

		await pane.type(0, 'zero\nzero2\n');
		await pane.go('b.txt');
		await pane.type(0, 'other\n');
		await pane.go('a.txt');

		expect(pane.text()).toBe('zero\nzero2\none\ntwo\nthree\nFOUR\n');

		await pane.leave(-1);

		expect(repo.files['a.txt']).toBe(
			'zero\nzero2\none\ntwo\nthree\nfour\n',
		);
		await pane.go('b.txt');
		expect(pane.text()).toBe('other\nQ\n');
	});

	test('goes when it is left out, and pressing again takes no line of the file', async () => {
		repo.index = { 'a.txt': 'a\nb\nc0\n', 'b.txt': 'q\n' };
		repo.files = { 'a.txt': 'a\nb\nc\n', 'b.txt': 'Q\n' };

		const pane = await open();

		await pane.type(2, 'NEW\n');
		// with the machine busy, what was typed is not a change yet at the first press
		await vi.waitFor(
			async () => {
				if (pane.text().includes('NEW')) await pane.leave(0);

				expect(pane.text()).toBe('a\nb\nc\n');
			},
			{ timeout: 4000 },
		);
		await pane.leave(0);

		// the change that was there: nothing of `b`
		await vi.waitFor(() => expect(repo.files['a.txt']).toBe('a\nb\nc0\n'));
	});

	test.each(['\n', '\r\n'])(
		'once saved is not told as a change of somebody else (%j)',
		async (end) => {
			repo.slow = 150;
			repo.index = { 'a.txt': `a${end}b${end}`, 'b.txt': 'q\n' };
			repo.files = { 'a.txt': `a${end}B${end}`, 'b.txt': 'Q\n' };

			const pane = await open();

			await pane.type(0, 'x');

			const saving = pane.save();

			// more is typed while the state of the repository is read
			await wait(30);
			await pane.type(0, 'y');
			await saving;

			expect(repo.files['a.txt']).toBe(`xa${end}B${end}`);
			expect(pane.says('changed on disk')).toBe(false);
			expect(pane.text()).toBe('yxa\nB\n');

			await pane.save();

			expect(repo.files['a.txt']).toBe(`yxa${end}B${end}`);
			expect(pane.says('Ctrl+S')).toBe(false);
		},
	);

	test('stays when somebody else changes the file, which is told', async () => {
		repo.index = { 'a.txt': 'a\n', 'b.txt': 'q\n' };
		repo.files = { 'a.txt': 'A\n', 'b.txt': 'Q\n' };

		const pane = await open();

		await pane.type(0, 'mine ');
		await pane.go('b.txt');
		repo.files['a.txt'] = 'theirs\n';
		forgetVersions();
		await pane.go('a.txt');

		expect(pane.text()).toBe('mine A\n');
		expect(pane.says('changed on disk')).toBe(true);
		await pane.save();
		expect(repo.files['a.txt']).toBe('theirs\n');
	});

	test('is staged with a file that is new', async () => {
		repo.index = { 'b.txt': 'q\n' };
		repo.files = { 'a.txt': 'one\n', 'b.txt': 'Q\n' };

		const pane = await open();

		expect(
			[...pane.container.querySelectorAll('ins, del')].map(
				(count) => count.textContent,
			),
		).toStrictEqual(['+1', '−0']);

		await pane.type(4, 'two\n');
		await vi.waitFor(
			async () => {
				if (repo.staged.length === 0) await pane.take();

				expect(repo.staged).toStrictEqual(['one\ntwo\n']);
			},
			{ timeout: 4000 },
		);
	});
});
