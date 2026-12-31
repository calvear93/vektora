import { describe, expect, test } from 'vitest';
import { type HttpConfig } from '../../../ipc/ipc.model.ts';
import {
	dropEnvironment,
	environmentPlan,
	environmentProblem,
	environmentSecrets,
	formatVariables,
	parseVariables,
	putEnvironment,
	rowsOf,
	rowsProblem,
	secretNameFor,
	secretOf,
	type VariableRow,
} from './environments.model.ts';

const http: HttpConfig = {
	activeEnvironment: 'dev',
	variables: { version: 'v1' },
	environments: [
		{ name: 'dev', variables: { host: 'dev.example.com' } },
		{ name: 'qa', variables: { host: 'qa.example.com' } },
	],
};

describe('environments', () => {
	test('the values a person writes are read, and what is not one is told', () => {
		const read = parseVariables(
			'# where\r\nhost = dev.example.com\n\npath=/a=b\n no name here\n= x',
		);

		expect(read.variables).toEqual({
			host: 'dev.example.com',
			path: '/a=b',
		});
		expect(read.bad).toEqual(['no name here', '= x']);
	});

	test('values are written back as they are read', () => {
		const text = formatVariables({ host: 'h', zone: 'b' });

		expect(text).toBe('host = h\nzone = b');
		expect(parseVariables(text).variables).toEqual({
			host: 'h',
			zone: 'b',
		});
	});

	test('a name that is not one, a name taken and a bad line are problems', () => {
		const problem = (name: string, bad: string[] = []) =>
			environmentProblem({ bad, name, taken: ['dev'] });

		expect(problem('qa')).toBeNull();
		expect(problem('pre-prod.1')).toBeNull();
		expect(problem('')).toBe('name');
		expect(problem('two words')).toBe('name');
		expect(problem('dev')).toBe('taken');
		expect(problem('qa', ['oops'])).toBe('variables');
	});

	test('an environment is added at the end, or kept over the one it was', () => {
		const added = putEnvironment(http, { name: 'prod', variables: {} });

		expect(added.environments.map(({ name }) => name)).toEqual([
			'dev',
			'qa',
			'prod',
		]);
		expect(added.activeEnvironment).toBe('dev');

		const renamed = putEnvironment(
			http,
			{ name: 'local', variables: { host: 'localhost' } },
			'dev',
		);

		expect(renamed.environments.map(({ name }) => name)).toEqual([
			'local',
			'qa',
		]);
		// the active one is still the active one under its new name
		expect(renamed.activeEnvironment).toBe('local');
		// and the values of every environment are left alone
		expect(renamed.variables).toEqual({ version: 'v1' });
	});

	test('with the active environment gone, none is active', () => {
		expect(dropEnvironment(http, 'qa').activeEnvironment).toBe('dev');

		const dropped = dropEnvironment(http, 'dev');

		expect(dropped.activeEnvironment).toBe('');
		expect(dropped.environments).toHaveLength(1);
		expect(dropped.variables).toEqual({ version: 'v1' });
	});
});

describe('values kept as secrets', () => {
	const row = (change: Partial<VariableRow>): VariableRow => ({
		id: change.name ?? 'row',
		allowRun: false,
		hosts: '',
		isSecret: false,
		name: '',
		secretName: '',
		value: '',
		...change,
	});

	test('a value that is a reference and nothing else is a secret', () => {
		expect(secretOf('{{secret:QA_TOKEN}}')).toBe('QA_TOKEN');
		expect(secretOf(' {{ secret: QA_TOKEN }} ')).toBe('QA_TOKEN');
		expect(secretOf('Bearer {{secret:QA_TOKEN}}')).toBeNull();
		expect(secretOf('{{secret:lower}}')).toBeNull();
		expect(secretOf('qa.example.com')).toBeNull();
	});

	test('a secret is named after its environment and its value, once', () => {
		expect(secretNameFor('qa', 'token', [])).toBe('QA_TOKEN');
		expect(secretNameFor('my.env', 'api-key', [])).toBe('MY_ENV_API_KEY');
		expect(secretNameFor('1st', 'x', [])).toBe('V_1ST_X');
		expect(secretNameFor('qa', 'token', ['QA_TOKEN', 'QA_TOKEN_2'])).toBe(
			'QA_TOKEN_3',
		);
	});

	test('the rows of an environment hide what is kept as a secret', () => {
		expect(
			rowsOf(
				{
					name: 'qa',
					variables: {
						host: 'qa.example.com',
						token: '{{secret:QA_TOKEN}}',
					},
				},
				[
					{
						allowedHosts: ['api.example.com', '*.qa.example.com'],
						allowRun: true,
						name: 'QA_TOKEN',
					},
				],
			),
		).toEqual([
			row({ name: 'host', value: 'qa.example.com' }),
			row({
				allowRun: true,
				hosts: 'api.example.com, *.qa.example.com',
				isSecret: true,
				name: 'token',
				secretName: 'QA_TOKEN',
			}),
		]);
	});

	test('what is wrong with the rows is said, with the value that has it', () => {
		const secret = (change: Partial<VariableRow>) =>
			row({
				hosts: 'api.example.com',
				isSecret: true,
				name: 'token',
				value: 'long-enough',
				...change,
			});

		expect(
			rowsProblem([row({}), row({ name: 'host', value: 'x' })]),
		).toBeNull();
		expect(rowsProblem([row({ name: 'my host', value: 'x' })])).toEqual({
			name: 'my host',
			problem: 'variableName',
		});
		expect(
			rowsProblem([row({ name: 'a', value: '1' }), row({ name: 'a' })]),
		).toEqual({ name: 'a', problem: 'variableTaken' });
		expect(rowsProblem([secret({ hosts: ' ' })])?.problem).toBe('hosts');
		expect(rowsProblem([secret({ hosts: '*.com' })])?.problem).toBe('host');
		expect(rowsProblem([secret({ value: 'short' })])?.problem).toBe(
			'value',
		);
		// one that is kept may keep the value it has
		expect(
			rowsProblem([secret({ secretName: 'QA_TOKEN', value: '' })]),
		).toBeNull();
		expect(rowsProblem([secret({})])).toBeNull();
	});

	test('keeping an environment says which secrets to keep and to forget', () => {
		const plan = environmentPlan(
			'qa',
			[
				row({ name: 'host', value: ' qa.example.com ' }),
				row({
					allowRun: true,
					hosts: 'API.example.com,\n*.qa.example.com',
					isSecret: true,
					name: 'token',
					value: ' typed as it is ',
				}),
				row({
					hosts: 'db.example.com',
					isSecret: true,
					name: 'password',
					secretName: 'QA_PASSWORD',
				}),
				row({}),
			],
			{
				old: '{{secret:QA_OLD}}',
				password: '{{secret:QA_PASSWORD}}',
			},
			['QA_TOKEN', 'QA_PASSWORD', 'QA_OLD'],
		);

		expect(plan.variables).toEqual({
			host: 'qa.example.com',
			password: '{{secret:QA_PASSWORD}}',
			token: '{{secret:QA_TOKEN_2}}',
		});
		expect(plan.keep).toEqual([
			{
				value: ' typed as it is ',
				secret: {
					allowedHosts: ['api.example.com', '*.qa.example.com'],
					allowRun: true,
					name: 'QA_TOKEN_2',
					note: 'qa.token',
				},
			},
			{
				value: undefined,
				secret: {
					allowedHosts: ['db.example.com'],
					allowRun: false,
					name: 'QA_PASSWORD',
					note: 'qa.password',
				},
			},
		]);
		expect(plan.drop).toEqual(['QA_OLD']);
	});

	test('the secrets of the environments are the ones their values name', () => {
		expect(
			environmentSecrets({
				activeEnvironment: '',
				variables: { token: '{{secret:TOKEN}}' },
				environments: [
					{ name: 'qa', variables: { a: '{{secret:QA_A}}', b: 'x' } },
					{ name: 'prod', variables: { a: '{{secret:PROD_A}}' } },
				],
			}),
		).toEqual(['TOKEN', 'QA_A', 'PROD_A']);
		// one of every environment is named after itself alone
		expect(secretNameFor('', 'token', [])).toBe('TOKEN');
	});
});
