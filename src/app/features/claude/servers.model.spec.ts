import { describe, expect, test } from 'vitest';
import {
	readServers,
	type ServerForm,
	serverOf,
	serverText,
} from './servers.model.ts';

const FORM: ServerForm = {
	args: '-y\n@scope/server\na folder/with "quotes"\n',
	command: 'npx',
	kind: 'stdio',
	name: 'files',
	url: '',
	variables: [],
};

const variable = (name: string, value: string, secret = '') => ({
	id: name,
	name,
	secret,
	value,
});

describe('a server that is pasted', () => {
	test.each([
		['a file', '{"mcpServers":{"one":{"command":"npx"}}}'],
		['only its list', '{"one":{"command":"npx"}}'],
		['an entry with no braces', '"one": {"command":"npx"},'],
		['one with no name', '{"command":"npx"}'],
	])('is read from %s', (_, text) => {
		expect(readServers(text, 'one')).toStrictEqual([
			{ name: 'one', server: { command: 'npx' } },
		]);
	});

	test('is told as an address when it only has one', () => {
		expect(
			readServers('{"web":{"url":"https://example.com/mcp"}}', ''),
		).toStrictEqual([
			{
				name: 'web',
				server: { type: 'http', url: 'https://example.com/mcp' },
			},
		]);
	});

	test.each([
		['json', '{'],
		['shape', '[]'],
		['shape', '{"one":{"args":[]}}'],
		['empty', '{}'],
		['name', '{"command":"npx"}'],
		['name', '{"a b":{"command":"npx"}}'],
	])('is told as wrong: %s', (problem, text) => {
		expect(readServers(text, '')).toBe(problem);
	});
});

describe('a server that is written', () => {
	test('keeps each argument whole', () => {
		const made = serverOf(
			{ ...FORM, variables: [variable('MODE', 'fast')] },
			'cli',
		);

		expect(made).toStrictEqual({
			name: 'files',
			server: {
				args: ['-y', '@scope/server', 'a folder/with "quotes"'],
				command: 'npx',
				env: { MODE: 'fast' },
				type: 'stdio',
			},
		});
		expect(typeof made === 'object' && serverText(made.server)).toBe(
			String.raw`npx -y @scope/server "a folder/with \"quotes\""`,
		);
	});

	test('takes its secrets from the store, and none is written', () => {
		expect(
			serverOf(
				{
					...FORM,
					args: '',
					variables: [
						variable('TOKEN', '', 'GITHUB_TOKEN'),
						variable('KEY', '', 'KEY'),
					],
				},
				'cli',
			),
		).toStrictEqual({
			name: 'files',
			server: {
				command: 'cli',
				type: 'stdio',
				args: [
					'run',
					'--secret',
					'GITHUB_TOKEN=TOKEN',
					'--secret',
					'KEY',
					'--',
					'npx',
				],
			},
		});
	});

	test('is an address with its headers', () => {
		expect(
			serverOf(
				{
					...FORM,
					kind: 'http',
					url: 'https://example.com/mcp',
					variables: [variable('X-Team', 'a')],
				},
				'cli',
			),
		).toStrictEqual({
			name: 'files',
			server: {
				headers: { 'X-Team': 'a' },
				type: 'http',
				url: 'https://example.com/mcp',
			},
		});
	});

	test.each([
		['name', { name: '--scope' }],
		['command', { command: ' ' }],
		['address', { kind: 'http' as const, url: 'example.com' }],
		['variable', { variables: [variable('A B', 'x')] }],
	])('is told as wrong: %s', (problem, change) => {
		expect(serverOf({ ...FORM, ...change }, 'cli')).toBe(problem);
	});
});
