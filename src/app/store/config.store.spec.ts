import { createStore } from 'jotai';
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
	vi,
} from 'vitest';
import { type Config } from '../ipc/ipc.model.ts';
import {
	adoptConfigAtom,
	applyHeldAtom,
	configAtom,
	configSaved,
	dropHeldAtom,
	heldPlacesAtom,
	holdConfigAtom,
	saveConfigAtom,
	draftConfigAtom,
	onSettledAtom,
	updateConfigAtom,
	updateDraftAtom,
} from './config.store.ts';

const written: number[] = [];
const sent: unknown[] = [];
/** Whether the core cannot write them. */
let isLocked = false;

vi.mock('../ipc/ipc.ts', () => ({
	ipc: () => ({
		configSet: (config: { step: number }) => {
			if (isLocked) return Promise.reject(new Error('it is read only'));

			written.push(config.step);
			sent.push(config);

			return Promise.resolve();
		},
	}),
}));

/** Settings with a number in them, which is all these tests change. */
const withStep = (step: number) => ({ step }) as unknown as Config;

describe('saving the settings', () => {
	// one clock for all of them: the store remembers when it last wrote
	beforeAll(() => {
		vi.useFakeTimers();
	});

	beforeEach(() => {
		// far from the writes of the test before
		vi.advanceTimersByTime(10_000);
		written.length = 0;
	});

	afterAll(() => {
		vi.useRealTimers();
	});

	test('a form is told that they were not saved, and nothing changes', async () => {
		const store = createStore();

		store.set(configAtom, withStep(0));
		isLocked = true;

		await expect(
			store.set(saveConfigAtom, () => withStep(1)),
		).rejects.toThrow('it is read only');
		expect(store.get(configAtom)).toStrictEqual(withStep(0));

		// tried again once it can be
		isLocked = false;
		vi.advanceTimersByTime(1000);
		await store.set(saveConfigAtom, () => withStep(1));
		expect(written).toStrictEqual([1]);
		expect(store.get(configAtom)).toStrictEqual(withStep(1));
	});

	test('a change alone is written at once', async () => {
		const store = createStore();

		store.set(configAtom, withStep(0));
		await store.set(updateConfigAtom, () => withStep(1));

		expect(written).toStrictEqual([1]);
	});

	test('the ones that come right after are written together, the last one', async () => {
		const store = createStore();

		store.set(configAtom, withStep(0));

		const first = store.set(updateConfigAtom, () => withStep(1));
		const rest = [2, 3, 4].map((step) =>
			store.set(updateConfigAtom, () => withStep(step)),
		);

		// the interface follows each one
		expect(store.get(configAtom)).toStrictEqual(withStep(4));
		expect(written).toStrictEqual([1]);

		await vi.advanceTimersByTimeAsync(250);
		await Promise.all([first, ...rest]);

		expect(written).toStrictEqual([1, 4]);
	});

	test('who asks the core about them has them written first', async () => {
		const store = createStore();

		store.set(configAtom, withStep(0));
		void store.set(updateConfigAtom, () => withStep(1));
		void store.set(updateConfigAtom, () => withStep(2));

		expect(written).toStrictEqual([1]);

		await configSaved();

		expect(written).toStrictEqual([1, 2]);
	});

	test('with the settings open, nothing changes until it is applied', async () => {
		const store = createStore();

		store.set(configAtom, withStep(0));
		store.set(holdConfigAtom);
		await store.set(updateDraftAtom, () => withStep(1));
		await configSaved();

		// the window shows it; the app stays as it was
		expect(store.get(draftConfigAtom)).toStrictEqual(withStep(1));
		expect(store.get(configAtom)).toStrictEqual(withStep(0));
		expect(store.get(heldPlacesAtom)).toStrictEqual([['step']]);
		expect(written).toStrictEqual([]);

		await store.set(applyHeldAtom);

		expect(written).toStrictEqual([1]);
		expect(store.get(configAtom)).toStrictEqual(withStep(1));
		expect(store.get(heldPlacesAtom)).toStrictEqual([]);

		await store.set(updateDraftAtom, () => withStep(2));
		store.set(dropHeldAtom);

		expect(store.get(draftConfigAtom)).toStrictEqual(withStep(1));
		expect(written).toStrictEqual([1]);
	});

	test('with them closed, the same change is written', async () => {
		const store = createStore();

		store.set(configAtom, withStep(0));
		await store.set(updateDraftAtom, () => withStep(1));

		expect(written).toStrictEqual([1]);
		expect(store.get(configAtom)).toStrictEqual(withStep(1));
	});

	test('one change is taken back, and the others wait', async () => {
		const store = createStore();
		const as = (window: object, step: number) =>
			({ step, window }) as unknown as Config;

		store.set(configAtom, as({ zoom: 1 }, 0));
		store.set(holdConfigAtom);
		await store.set(updateDraftAtom, () => as({ tabs: 'top', zoom: 2 }, 5));
		store.set(dropHeldAtom, [
			['window', 'zoom'],
			['window', 'tabs'],
		]);

		expect(store.get(draftConfigAtom)).toStrictEqual(as({ zoom: 1 }, 5));
		expect(store.get(heldPlacesAtom)).toStrictEqual([['step']]);
	});

	test('what follows a change is done once it is applied, and only once', async () => {
		const store = createStore();
		const job = vi.fn();

		store.set(configAtom, withStep(0));
		await store.set(onSettledAtom, job);

		expect(job).toHaveBeenCalledTimes(1);

		store.set(holdConfigAtom);
		await store.set(updateDraftAtom, () => withStep(1));
		await store.set(onSettledAtom, job);

		expect(job).toHaveBeenCalledTimes(1);

		await store.set(applyHeldAtom);
		vi.advanceTimersByTime(1000);
		await store.set(updateDraftAtom, () => withStep(2));
		await store.set(applyHeldAtom);

		expect(job).toHaveBeenCalledTimes(2);
	});

	test('what is done out of them is written without what waits, which stays', async () => {
		const store = createStore();
		const as = (step: number, name: string) =>
			({ name, step }) as unknown as Config;

		store.set(configAtom, as(0, 'a'));
		store.set(holdConfigAtom);
		await store.set(updateDraftAtom, (config) => ({
			...config,
			name: 'b',
		}));
		await store.set(
			updateConfigAtom,
			(config) => ({ ...config, step: 7 }) as unknown as Config,
		);

		expect(written).toStrictEqual([7]);
		expect(sent.at(-1)).toStrictEqual(as(7, 'a'));
		expect(store.get(configAtom)).toStrictEqual(as(7, 'a'));
		expect(store.get(draftConfigAtom)).toStrictEqual(as(7, 'b'));

		// another window writes meanwhile
		store.set(adoptConfigAtom, as(9, 'a'));

		expect(store.get(draftConfigAtom)).toStrictEqual(as(9, 'b'));
		expect(store.get(heldPlacesAtom)).toStrictEqual([['name']]);
	});

	test('what cannot be applied stays to be, and the app as it was', async () => {
		const store = createStore();

		store.set(configAtom, withStep(0));
		store.set(holdConfigAtom);
		await store.set(updateDraftAtom, () => withStep(1));
		isLocked = true;

		await expect(store.set(applyHeldAtom)).rejects.toThrow(
			'it is read only',
		);
		isLocked = false;

		expect(store.get(configAtom)).toStrictEqual(withStep(0));
		expect(store.get(heldPlacesAtom)).toStrictEqual([['step']]);
	});
});
