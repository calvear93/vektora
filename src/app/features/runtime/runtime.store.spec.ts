import { createStore } from 'jotai';
import { expect, test, vi } from 'vitest';
import { type ShellRuntime } from '../../ipc/ipc.model.ts';
import { askRuntimeAtom, runtimesAtom } from './runtime.store.ts';

type Answer = (runtime: ShellRuntime | null) => void;

const asked: Array<{ answer: Answer; folder?: string }> = [];

vi.mock('../../ipc/ipc.ts', () => ({
	ipc: () => ({
		ptyRuntime: (_id: number, folder?: string) =>
			new Promise<ShellRuntime | null>((answer) => {
				asked.push({ answer, folder });
			}),
	}),
}));
vi.mock('../terminal/terminal.registry.ts', () => ({
	getSession: (paneId: string) =>
		paneId === 'none' ? undefined : { pty: 7 },
}));

const node = (version: string): ShellRuntime => ({
	asked: null,
	engines: null,
	isInitial: false,
	programs: [{ kind: 'node', path: '/bin/node', version }],
});

test('of what is asked at once only the last is shown', async () => {
	const store = createStore();
	const ask = (folder: string) =>
		store.set(askRuntimeAtom, { folder, paneId: 'one' });
	const done = ask('/a');

	void ask('/b');
	void ask('/c');
	expect(asked.map(({ folder }) => folder)).toStrictEqual(['/a']);

	asked[0].answer(node('20.0.0'));
	await vi.waitFor(() => expect(asked).toHaveLength(2));
	expect(asked[1].folder).toBe('/c');
	expect(store.get(runtimesAtom)).toStrictEqual({});

	asked[1].answer(node('22.0.0'));
	await done;
	expect(store.get(runtimesAtom).one.programs[0].version).toBe('22.0.0');

	// one that is not known any more is not shown
	const gone = ask('/d');

	asked[2].answer(null);
	await gone;
	expect(store.get(runtimesAtom)).toStrictEqual({});
});

test('a terminal that does not run is not asked about', async () => {
	const before = asked.length;

	await createStore().set(askRuntimeAtom, { paneId: 'none' });
	expect(asked).toHaveLength(before);
});
