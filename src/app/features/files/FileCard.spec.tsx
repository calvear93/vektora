import { cleanup, render, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, describe, expect, test } from 'vitest';
import { type FileEntry } from '../../ipc/ipc.model.ts';
import { type Pane } from '../workspace/tabs.model.ts';
import { workspaceAtom } from '../workspace/workspace.store.ts';
import { changedText, FileCard, sizeText } from './FileCard.tsx';

const NOW = Date.UTC(2026, 11, 26, 18, 0);
const entry = (change: Partial<FileEntry> = {}): FileEntry => ({
	hidden: false,
	kind: 'file',
	modified: Date.now() - 5 * 60_000,
	name: 'routes.ts',
	path: 'C:/work/src/api/routes.ts',
	size: 12_700,
	...change,
});
const document = (isDirty: boolean): Pane => ({
	id: 'file',
	document: { isPreview: false, path: String.raw`C:\work\src\api\Routes.ts` },
	isDirty,
	kind: 'document',
	launch: { args: [], command: '' },
	title: 'routes.ts',
});
const show = (shown: FileEntry, panes: Pane[] = [], mark?: 'modified') => {
	const store = createStore();

	store.set(workspaceAtom, {
		...store.get(workspaceAtom),
		tabs: panes.map((pane) => ({
			activePaneId: pane.id,
			id: pane.id,
			panes: [pane],
		})),
	});

	return render(
		<Provider store={store}>
			<FileCard entry={shown} mark={mark} root='C:/work' />
		</Provider>,
	);
};

describe('sizeText', () => {
	test('is the size in the unit that fits', () => {
		expect(sizeText(0, 'en')).toBe('0 B');
		expect(sizeText(1023, 'en')).toBe('1,023 B');
		expect(sizeText(12_700, 'en')).toBe('12.4 KB');
		expect(sizeText(5 * 1024 ** 2, 'en')).toBe('5 MB');
		expect(sizeText(3.5 * 1024 ** 3, 'es')).toBe('3,5 GB');
	});
});

describe('changedText', () => {
	test('is how long ago with its date, and the date alone for an old one', () => {
		const recent = changedText(NOW - 5 * 60_000, 'en', NOW);
		const old = changedText(NOW - 40 * 24 * 3_600_000, 'en', NOW);

		expect(recent).toMatch(/^5 min\. ago · .*2026/u);
		expect(old).not.toContain('·');
		expect(old).toContain('2026');
	});
});

describe(FileCard, () => {
	afterEach(cleanup);

	test('says what git says of a file, when it changed, its size and its folder', () => {
		show(entry(), [], 'modified');

		expect(screen.getByText('routes.ts')).toBeInTheDocument();
		expect(screen.getByText('Modified')).toHaveAttribute(
			'data-mark',
			'modified',
		);
		expect(screen.getByText(/^5 min\. ago · /u)).toBeInTheDocument();
		expect(screen.getByText('12.4 KB')).toBeInTheDocument();
		// from the root of its tree
		expect(screen.getByText('src/api')).toBeInTheDocument();
		expect(screen.queryByText('Open in a tab')).not.toBeInTheDocument();
	});

	test('says that it is open, and that it has changes not saved', () => {
		const { unmount } = show(entry(), [document(false)]);

		expect(screen.getByText('Open in a tab')).toBeInTheDocument();
		unmount();
		show(entry(), [document(true)]);
		expect(
			screen.getByText('Open, with changes not saved'),
		).toHaveAttribute('data-dirty');
	});

	test('of a folder says that something changed inside, and no size', () => {
		show(
			entry({
				kind: 'dir',
				modified: 0,
				name: 'api',
				path: 'C:/work/src/api',
				size: 0,
			}),
			[],
			'modified',
		);

		expect(screen.getByText('Changes inside')).toBeInTheDocument();
		expect(screen.queryByText('Size')).not.toBeInTheDocument();
		expect(screen.queryByText('Changed')).not.toBeInTheDocument();
		expect(screen.getByText('src')).toBeInTheDocument();
	});
});
