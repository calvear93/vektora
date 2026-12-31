import { createStore } from 'jotai';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
	type DeviceCode,
	type HttpConfig,
	type TokenInfo,
} from '../../../ipc/ipc.model.ts';
import { newOauth } from './oauth.model.ts';
import {
	loginAtom,
	loginsAtom,
	putToken,
	stopLoginAtom,
	tokenKey,
	tokensAtom,
} from './oauth.store.ts';

const HTTP: HttpConfig = {
	activeEnvironment: '',
	auth: [newOauth('people')],
	environments: [{ name: 'qa', variables: {} }],
	variables: {},
};
const login: {
	end: (error?: Error) => void;
	tell: (code: DeviceCode) => void;
} = { end: () => undefined, tell: () => undefined };

vi.mock('../../../ipc/ipc.ts', () => ({
	ipc: () => ({
		oauth: {
			cancel: () => {
				login.end(new Error('stopped'));

				return Promise.resolve();
			},
			list: (): Promise<TokenInfo[]> =>
				Promise.resolve([
					{ name: 'people', scope: '', status: 'ready' },
				]),
			login: () =>
				new Promise<void>((resolve, reject) => {
					login.end = (error) => (error ? reject(error) : resolve());
				}),
			onDevice: (tell: (code: DeviceCode) => void) => {
				login.tell = tell;

				return Promise.resolve(() => undefined);
			},
		},
	}),
}));

describe('where a token is in the settings', () => {
	test('a new one goes last', () => {
		const http = putToken(HTTP, newOauth('other'), '');

		expect(http.auth?.map(({ name }) => name)).toStrictEqual([
			'people',
			'other',
		]);
	});

	test('one with another name stays in its place', () => {
		const http = putToken(
			{ ...HTTP, auth: [newOauth('people'), newOauth('b')] },
			newOauth('persons'),
			'',
			{ environment: '', name: 'people' },
		);

		expect(http.auth?.map(({ name }) => name)).toStrictEqual([
			'persons',
			'b',
		]);
	});

	test('one that goes to an environment leaves the place it had', () => {
		const http = putToken(HTTP, newOauth('people'), 'qa', {
			environment: '',
			name: 'people',
		});

		expect(http.auth).toStrictEqual([]);
		expect(http.environments[0]?.auth?.[0]?.name).toBe('people');
	});
});

describe('logging in', () => {
	const key = tokenKey('qa', 'people');
	let store: ReturnType<typeof createStore>;

	beforeEach(() => {
		store = createStore();
	});

	test('it waits, tells the code, and knows the token after', async () => {
		const done = store.set(loginAtom, {
			environment: 'qa',
			name: 'people',
		});

		await vi.waitFor(() =>
			expect(store.get(loginsAtom)[key]).toBeDefined(),
		);
		login.tell({
			environment: 'other',
			name: 'people',
			seconds: 1,
			url: '',
			userCode: 'NOT-MINE',
		});
		expect(store.get(loginsAtom)[key]?.code).toBeUndefined();
		login.tell({
			environment: 'qa',
			name: 'people',
			seconds: 300,
			url: 'https://auth.example/device',
			userCode: 'ABCD-EFGH',
		});
		expect(store.get(loginsAtom)[key]?.code?.userCode).toBe('ABCD-EFGH');

		login.end();
		await done;
		expect(store.get(loginsAtom)[key]).toBeUndefined();
		expect(store.get(tokensAtom)['qa']?.[0]?.status).toBe('ready');
	});

	test('one that is stopped is no failure', async () => {
		const at = { environment: 'qa', name: 'people' };
		const done = store.set(loginAtom, at);

		await vi.waitFor(() =>
			expect(store.get(loginsAtom)[key]).toBeDefined(),
		);
		await Promise.resolve();
		await store.set(stopLoginAtom, at);
		await expect(done).resolves.toBeUndefined();
		expect(store.get(loginsAtom)[key]).toBeUndefined();
	});

	test('one that fails does not stay waiting', async () => {
		const done = store.set(loginAtom, {
			environment: 'qa',
			name: 'people',
		});

		await vi.waitFor(() =>
			expect(store.get(loginsAtom)[key]).toBeDefined(),
		);
		await Promise.resolve();
		login.end(new Error('nobody logged in'));
		await expect(done).rejects.toThrow('nobody logged in');
		expect(store.get(loginsAtom)[key]).toBeUndefined();
	});
});
