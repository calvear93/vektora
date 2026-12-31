import { createStore } from 'jotai';
import { describe, expect, test } from 'vitest';
import { openFirstTerminalAtom, workspaceAtom } from './workspace.store.ts';

const saved = (id: string, parentId?: string) => ({
	id,
	panes: [{ file: `C:/work/${id}.md`, title: id }],
	parentId,
});

/** The tabs after a run that kept these: each with the title of what it is under. */
const reopen = async (tabs: Array<ReturnType<typeof saved>>) => {
	const store = createStore();

	await store.set(openFirstTerminalAtom, {
		session: { groups: [], tabs, version: 1 },
	});

	const { tabs: opened } = store.get(workspaceAtom);

	return opened.map(({ panes, parentId }) => [
		panes[0].title,
		opened.find(({ id }) => id === parentId)?.panes[0].title,
	]);
};

describe('tabs opened again in the next run', () => {
	test('a file is under its tab, whatever the ids are now', async () => {
		await expect(
			reopen([saved('a'), saved('b'), saved('x', 'a')]),
		).resolves.toStrictEqual([
			['a.md', undefined],
			['x.md', 'a.md'],
			['b.md', undefined],
		]);
	});

	test('one whose tab did not come back is loose', async () => {
		await expect(
			reopen([saved('a'), saved('x', 'gone')]),
		).resolves.toStrictEqual([
			['a.md', undefined],
			['x.md', undefined],
		]);
	});
});
