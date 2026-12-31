import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { newOauth } from '../features/api/auth/oauth.model.ts';
import { newCookie } from '../features/api/cookies/jar.model.ts';
import { type HttpConfig } from './ipc.model.ts';
import { createDemoSecrets } from './secrets.demo.ts';

const http: HttpConfig = {
	activeEnvironment: 'qa',
	auth: [{ ...newOauth('main'), grant: 'deviceCode' }],
	environments: [{ name: 'qa', variables: {} }],
	variables: {},
};
const run = (text: string) => ({
	id: 'a',
	fresh: false,
	index: 0,
	path: 'x.http',
	text,
	trusted: true,
});

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('the preview goes with what the core does', () => {
	test('a request asks for somebody to log in, and then goes', async () => {
		const demo = createDemoSecrets(() => http);
		const text =
			'# @common-auth oauth2 main\n# @common-header X-A: b\nGET https://api.example.com/x\n';
		const told: string[] = [];

		await demo.oauth.onDevice(({ userCode }) => told.push(userCode));

		const [before] = await demo.http.run(run(text));

		expect(before).toMatchObject({ needsLogin: 'main', response: null });

		const login = demo.oauth.login('qa', 'main');

		await vi.runAllTimersAsync();
		await expect(login).resolves.toMatchObject({
			name: 'main',
			status: 'ready',
		});
		expect(told).toHaveLength(1);

		const [after] = await demo.http.run(run(text));

		expect(after?.needsLogin).toBeUndefined();
		expect(after?.sent?.headers).toStrictEqual([
			['X-A', 'b'],
			['Authorization', 'Bearer [secret:OAUTH]'],
		]);
		expect(after?.response?.cookiesSent).toStrictEqual(['session']);
		expect(after?.response?.timings?.waitMs).toBeGreaterThan(0);

		await demo.oauth.forget('qa', 'main');
		expect((await demo.oauth.list('qa'))[0]?.status).toBe('missing');
	});

	test('a login may be given up on', async () => {
		const { oauth } = createDemoSecrets(() => http);
		const login = oauth.login('qa', 'main');
		const failed = expect(login).rejects.toThrow('cancelled');

		await oauth.cancel('qa', 'main');
		await failed;
		await expect(oauth.login('qa', 'other')).rejects.toThrow('other');
	});

	test('cookies are written, renamed and taken away', async () => {
		const { cookies, http: runner } = createDemoSecrets(() => http);
		const cookie = { ...newCookie('api.example.com'), name: 'a' };

		await cookies.save('qa', cookie);

		const renamed = await cookies.save(
			'qa',
			{ ...cookie, name: 'b' },
			cookie,
		);

		expect(renamed.map(({ name }) => name)).toStrictEqual(['b', 'session']);

		const [step] = await runner.run(
			run('# @no-cookie-jar\nGET https://api.example.com/x\n'),
		);

		expect(step?.response?.cookiesSent).toBeUndefined();
		await expect(
			cookies.clear('qa', 'other.example.com'),
		).resolves.toHaveLength(2);
		await expect(cookies.remove('qa', renamed[0]!)).resolves.toHaveLength(
			1,
		);
		await expect(cookies.clear('qa')).resolves.toStrictEqual([]);
	});

	test('an authority is accepted by its mark', async () => {
		const { network } = createDemoSecrets(() => http);
		const [one] = await network.authorities('ca.pem');

		await network.accept([one!.fingerprint], true);
		expect((await network.authorities('ca.pem'))[0]?.isAccepted).toBe(true);
	});
});
