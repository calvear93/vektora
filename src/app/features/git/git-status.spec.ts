import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createBrowserIpc } from '../../ipc/ipc.browser.ts';
import { setIpc } from '../../ipc/ipc.ts';
import { forgetGitStatus, readGitStatus } from './git-status.ts';

describe('readGitStatus', () => {
	const bridge = createBrowserIpc();
	const status = vi.spyOn(bridge.git, 'status');

	beforeEach(() => {
		forgetGitStatus();
		status.mockClear();
		setIpc(bridge);
	});
	afterEach(() => setIpc());

	test('is one reading for all who ask at once', async () => {
		const [one, other] = await Promise.all([
			readGitStatus('/api'),
			readGitStatus('/api'),
		]);

		expect(one).toBe(other);
		expect(status).toHaveBeenCalledTimes(1);
	});

	test('is the same object while nothing changes', async () => {
		const one = await readGitStatus('/api');
		const other = await readGitStatus('/api');

		expect(status).toHaveBeenCalledTimes(2);
		expect(other).toBe(one);
	});

	test('takes the last one when it is young enough', async () => {
		await readGitStatus('/api');
		await readGitStatus('/api', { maxAge: 5000 });
		expect(status).toHaveBeenCalledTimes(1);
	});

	test('does not take one that began before git was told something', async () => {
		const before = readGitStatus('/api');

		await bridge.git.stage('/api', []);

		const after = await readGitStatus('/api', { isFresh: true });

		expect(status).toHaveBeenCalledTimes(2);
		expect(after?.files.every(({ unstaged }) => !unstaged)).toBe(true);
		await before;
		await bridge.git.unstage('/api', []);
	});

	test('gives what went wrong to who asked, and reads again after', async () => {
		status.mockRejectedValueOnce(new Error('no git'));
		await expect(readGitStatus('/api')).rejects.toThrow('no git');
		await expect(readGitStatus('/api')).resolves.not.toBeNull();
	});
});
