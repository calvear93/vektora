import { afterEach, describe, expect, test, vi } from 'vitest';
import { type Ipc } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { readVersions } from '../git/review/versions.cache.ts';
import { countLocal } from './local-versions.ts';
import { localSource } from './timeline.model.ts';

vi.mock(import('../../ipc/ipc.ts'));

const FILE = 'C:/work/api/routes.ts';
const TEXTS: Record<string, string> = {
	v1: 'one\n',
	v2: 'one\ntwo\nthree\n',
	v3: 'one\nthree\n',
};

/** The core, with some versions of a file and what it says now. */
const core = (now: () => string) => {
	const text = vi.fn((_path: string, id: string) =>
		Promise.resolve(TEXTS[id] ?? ''),
	);
	const versions = vi.fn();

	vi.mocked(ipc).mockReturnValue({
		files: { read: () => Promise.resolve({ text: now() }) },
		git: { versions },
		history: { text },
	} as unknown as Ipc);

	return { text, versions };
};

describe('the versions the app keeps', () => {
	// hooks
	afterEach(() => vi.resetAllMocks());

	test('are compared in the pane of changes, without asking git', async () => {
		const { text, versions } = core(() => 'now\n');
		const shown = {
			dir: 'C:/work/api',
			path: 'routes.ts',
			source: localSource({ from: 'v1', to: 'v2' }),
		};

		await expect(readVersions(shown, 'a')).resolves.toMatchObject({
			modified: TEXTS.v2,
			original: TEXTS.v1,
			whole: null,
		});
		expect(text).toHaveBeenCalledWith(FILE, 'v1');
		expect(versions).not.toHaveBeenCalled();

		// they do not change: another beat does not read them again
		await readVersions(shown, 'b');

		expect(text).toHaveBeenCalledTimes(2);
	});

	test('the file as it is now is read again when it changes', async () => {
		let now = 'one\n';

		core(() => now);

		const shown = {
			dir: 'C:/work/api',
			path: 'routes.ts',
			source: localSource({ from: 'v1', to: null }),
		};

		await expect(readVersions(shown, 'a')).resolves.toMatchObject({
			modified: 'one\n',
		});

		now = 'other\n';

		await expect(readVersions(shown, 'b')).resolves.toMatchObject({
			modified: 'other\n',
		});
	});

	test('the lines of a version are counted once', async () => {
		const { text } = core(() => '');

		await expect(
			countLocal(FILE, { from: 'v2', to: 'v3' }),
		).resolves.toStrictEqual({ added: 0, removed: 1 });

		const { length } = text.mock.calls;

		await countLocal(FILE, { from: 'v2', to: 'v3' });

		expect(text).toHaveBeenCalledTimes(length);
	});
});
