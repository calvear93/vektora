import { describe, expect, test } from 'vitest';
import { createDemoSecrets } from '../../ipc/secrets.demo.ts';
import {
	isHostPattern,
	isSecretName,
	parseHosts,
	secretProblem,
} from './secrets.model.ts';

describe('what a secret may be called and where it may go', () => {
	test('a name is capitals, digits and _, a letter first', () => {
		expect(['API_TOKEN', 'A', 'K8S_KEY_2'].every(isSecretName)).toBe(true);
		expect(
			['', 'token', '1A', 'MY-TOKEN', 'A B', '{{A}}'].some(isSecretName),
		).toBe(false);
	});

	test('a host is a name, or what is under a domain', () => {
		expect(
			[
				'api.example.com',
				'*.example.com',
				'localhost',
				'127.0.0.1',
			].every(isHostPattern),
		).toBe(true);
		expect(
			[
				'*',
				'*.com',
				'https://a.com',
				'a.com/x',
				'a b',
				'-a.com',
				'',
			].some(isHostPattern),
		).toBe(false);
	});

	test('hosts are read one per line or with commas, each once', () => {
		expect(
			parseHosts(
				' API.example.com.\n*.corp.example, api.example.com\n\n',
			),
		).toStrictEqual(['api.example.com', '*.corp.example']);
	});

	test('the first thing that keeps a secret from being kept is said', () => {
		const good = {
			hosts: ['api.example.com'],
			isNew: true,
			name: 'TOKEN',
			value: 'long-enough',
		};

		expect(secretProblem(good)).toBeNull();
		expect(secretProblem({ ...good, name: 'token' })).toBe('name');
		expect(secretProblem({ ...good, hosts: [] })).toBe('hosts');
		expect(secretProblem({ ...good, hosts: ['*.com'] })).toBe('host');
		expect(secretProblem({ ...good, value: 'short' })).toBe('value');
		expect(secretProblem({ ...good, value: '' })).toBe('value');
		// one that is kept already keeps its value when none is written
		expect(secretProblem({ ...good, isNew: false, value: '' })).toBeNull();
		expect(secretProblem({ ...good, isNew: false, value: 'short' })).toBe(
			'value',
		);
	});
});

describe('the secrets of the preview', () => {
	test('a value that is given is in nothing that comes back', async () => {
		const { http, secrets } = createDemoSecrets(() => ({
			activeEnvironment: '',
			environments: [],
			variables: { path: 'users' },
		}));
		const run = (text: string) =>
			http.run({
				id: 'run',
				fresh: false,
				trusted: false,
				index: 0,
				path: 'a.http',
				text,
			});
		const value = 'never-shown-9f8e7d';

		await secrets.save(
			{
				allowedHosts: ['api.example.com'],
				allowRun: false,
				name: 'MINE',
				note: '',
			},
			value,
		);

		const [step] = await run(
			'POST https://api.example.com/{{path}}\nAuthorization: Bearer {{ secret:MINE }}\n\n{"k":"{{secret:MINE}}"}',
		);
		const answer = step!.response!;
		const told = JSON.stringify([await secrets.list(), step]);

		expect(told).not.toContain(value);
		expect(answer.body).toContain('Bearer [secret:MINE]');
		expect(answer.body).toContain('https://api.example.com/users');
		expect(answer.redacted).toBe(2);
		expect(
			(await run('GET https://x/{{secret:NOPE}}'))[0]?.error,
		).toContain('NOPE');
	});
});
