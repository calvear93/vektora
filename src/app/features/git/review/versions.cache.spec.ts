import { beforeEach, describe, expect, test, vi } from 'vitest';
import { type FileVersions } from '../git.model.ts';
import { type ShownDiff } from '../git.store.ts';
import {
	forgetVersions,
	knownVersions,
	readVersions,
} from './versions.cache.ts';

const versions = vi.fn<(...args: unknown[]) => Promise<FileVersions>>();

vi.mock('../../../ipc/ipc.ts', () => ({ ipc: () => ({ git: { versions } }) }));

const of = (modified: string): FileVersions => ({
	binary: false,
	modified,
	modifiedId: modified,
	original: '',
	originalId: null,
	truncated: false,
	whole: null,
});
const change = (path: string, source = 'unstaged'): ShownDiff => ({
	dir: '/repo',
	path,
	source,
});

describe(readVersions, () => {
	beforeEach(() => {
		forgetVersions();
		versions.mockReset();
		versions.mockImplementation((_, path) =>
			Promise.resolve(of(String(path))),
		);
	});

	test('all who ask at once wait for one reading', async () => {
		const both = await Promise.all([
			readVersions(change('a'), '1'),
			readVersions(change('a'), '1'),
		]);

		expect(both[0]).toBe(both[1]);
		expect(versions).toHaveBeenCalledTimes(1);
		expect(knownVersions(change('a'))).toBe(both[0]);
	});

	test('a repository that changed is asked again, and the same text is the same object', async () => {
		const before = await readVersions(change('a'), '1');
		const after = await readVersions(change('a'), '2');

		expect(versions).toHaveBeenCalledTimes(2);
		expect(after).toBe(before);
	});

	test('a commit is read once', async () => {
		await readVersions(change('a', 'abc1234'), '1');
		await readVersions(change('a', 'abc1234'), '2');

		expect(versions).toHaveBeenCalledTimes(1);
	});

	test('one that could not be read is not remembered', async () => {
		versions.mockRejectedValueOnce(new Error('no'));

		await expect(readVersions(change('a'), '1')).rejects.toThrow('no');
		await expect(readVersions(change('a'), '1')).resolves.toStrictEqual(
			of('a'),
		);
	});

	test('the ones looked at longest ago are let go', async () => {
		for (let at = 0; at < 30; at++)
			await readVersions(change(`f${at}`), '1');

		expect(knownVersions(change('f0'))).toBeUndefined();
		expect(knownVersions(change('f29'))).toBeDefined();
	});
});
