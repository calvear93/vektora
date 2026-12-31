import { beforeAll, describe, expect, test } from 'vitest';
import { type ShellKind } from '../../drop/drop.model.ts';
import { KNOWN, readSpec, specNow } from './catalog.ts';
import { readLine } from './line.model.ts';
import { readOwn } from './spec.model.ts';
import {
	fromPast,
	fromSource,
	fromSpec,
	keysOf,
	pick,
	type Place,
	placeOf,
	type Suggestion,
	usesOf,
	variableIn,
} from './suggest.model.ts';

/** What the app ships of a program. */
const spec = (name: string) => specNow(name)!;

beforeAll(async () => {
	await Promise.all([...KNOWN].map((name) => readSpec(name)));
});

const at = (line: string) => {
	const [program, ...words] = line.split(' ');
	const place = placeOf(program, spec(program), words);

	if (Array.isArray(place)) throw new Error(`inside: ${place.join(' ')}`);

	return place;
};
const values = (list: readonly Suggestion[]) => list.map(({ value }) => value);

describe('the catalogue', () => {
	test('has something of every program it names', () => {
		expect([...KNOWN].filter((name) => !specNow(name))).toStrictEqual([]);
	});
});

describe('placeOf, with what is shipped', () => {
	test.each([
		['git switch', ['git:branches']],
		['git checkout', ['git:branches', 'git:changed', 'basic:files']],
		['git add', ['git:changed', 'basic:files', 'basic:folders']],
		['git stash pop', ['git:stashes']],
		['git push', ['git:remotes']],
		['git push origin', ['git:local']],
		['git branch -D', ['git:local']],
		['npm run', ['packages:scripts']],
		['pnpm remove', ['packages:dependencies']],
		['pnpm run --filter', ['packages:workspaces']],
		['pip install -r', ['python:requirements', 'basic:files']],
		['pip uninstall', ['python:installed']],
		['python -m', ['python:modules']],
		['cargo run --bin', ['native:bins']],
		['cargo test -p', ['native:crates']],
		['dotnet build', ['native:projects']],
		['make', ['tasks:make']],
		['just', ['tasks:just']],
		['docker compose up', ['tasks:services']],
		['docker logs', ['docker:running']],
		['docker rm', ['docker:containers']],
		['kubectl logs', ['docker:pods']],
		['ssh', ['ssh:hosts']],
		['gh pr checkout', ['cloud:pulls']],
		['fnm use', ['machine:node-versions']],
	])('looks for what %s takes', (line, sources) => {
		expect(at(line).sources).toStrictEqual(sources);
	});

	// what is written there is new: nothing there is would be of use
	test.each(['git commit -m', 'git switch -c', 'git log -n'])(
		'looks for nothing after %s',
		(line) => {
			expect(at(line).sources).toStrictEqual([]);
		},
	);

	test('goes into the command another one runs', () => {
		expect(
			placeOf('docker', spec('docker'), ['exec', 'web', 'git', 'switch']),
		).toStrictEqual(['git', 'switch']);
	});
});

describe('fromSpec', () => {
	test('tells the subcommands, and the options that were not given', () => {
		const git = values(fromSpec(at('git'), ''));

		expect(git).toContain('switch');
		expect(git.indexOf('switch')).toBeLessThan(git.indexOf('--version'));
		expect(values(fromSpec(at('git commit'), '--am'))).toContain('--amend');
		expect(
			values(fromSpec(at('git commit --amend'), '--am')),
		).not.toContain('--amend');
	});

	test('tells the name of an option that goes on with what is written', () => {
		expect(values(fromSpec(at('git switch'), '-c'))).toContain('-c');
		expect(values(fromSpec(at('git switch'), '--c'))).toContain('--create');
	});
});

describe('pick', () => {
	const of = (list: string, kind: Suggestion['kind'] = 'command') =>
		list.split(' ').map((value): Suggestion => ({ kind, value }));

	test('puts first what begins so, then what was used more', () => {
		expect(values(pick(of('status stash switch rest-st'), 'st'))).toStrictEqual(
			['status', 'stash', 'rest-st'],
		);
		expect(
			values(pick(of('status stash'), 'st', new Map([['stash', 3]]))),
		).toStrictEqual(['stash', 'status']);
	});

	test('leaves the options for who begins one, or for the end', () => {
		const all = [...of('--all -m', 'option'), ...of('main')];

		expect(values(pick(all, 'm'))).toStrictEqual(['main']);
		expect(values(pick(all, ''))).toStrictEqual(['main', '--all', '-m']);
		expect(values(pick(all, '--'))).toStrictEqual(['--all']);
	});

	test('does not offer what is written, but for a folder', () => {
		expect(pick(of('main'), 'main')).toStrictEqual([]);
		expect(values(pick(of('src', 'folder'), 'src'))).toStrictEqual(['src']);
	});

	test('compares the name of a path, once in its folder', () => {
		expect(
			values(pick(of('src/app src/main.ts', 'file'), 'src/ma')),
		).toStrictEqual(['src/main.ts']);
	});
});

describe('what was run before', () => {
	const past = [
		{ at: '1000', note: '3', value: 'git switch main' },
		{ at: '900', note: '1', value: 'git stash' },
	];

	test('says how much each word was used after the same ones', () => {
		expect([...usesOf(past, 'git ')]).toStrictEqual([
			['switch', 3],
			['stash', 1],
		]);
	});

	test('is offered while it goes on with the line', () => {
		expect(values(fromPast(past, 'git s', 9))).toStrictEqual([
			'git switch main',
			'git stash',
		]);
		expect(fromPast(past, 'git stash', 9)).toStrictEqual([]);
		expect(fromPast(past, '', 9)).toStrictEqual([]);
		expect(fromPast(past, '', 9, true)).toHaveLength(2);
	});
});

describe('keysOf', () => {
	const keys = (
		one: Suggestion,
		line: string,
		shell: ShellKind = 'powershell',
	) => keysOf(one, line, readLine(line, shell), shell);

	test('writes what is left of the word, and a space', () => {
		expect(keys({ kind: 'command', value: 'switch' }, 'git sw')).toBe('itch ');
		expect(
			keys({ kind: 'past', value: 'git switch main' }, 'git sw'),
		).toBe('itch main');
	});

	test('goes on inside a folder', () => {
		const src: Suggestion = { kind: 'folder', value: 'src' };

		expect(keys(src, 'cd s')).toBe('rc\\');
		expect(keys(src, 'cd s', 'posix')).toBe('rc/');
		expect(keys({ ...src, value: './src' }, 'cd ./s')).toBe('rc/');
		expect(keys({ ...src, value: 'two words' }, 'cd tw')).toBe(
			`\u007F\u007F'two words\\'`,
		);
	});

	test('writes a path of cmd as it reads it', () => {
		expect(
			keys({ kind: 'file', value: 'src/a.ts' }, 'type s', 'cmd'),
		).toBe('rc\\a.ts ');
	});

	test('names a variable as its shell does', () => {
		const path: Suggestion = { kind: 'variable', value: 'PATH' };

		expect(variableIn('$env:pa', 'powershell')).toBe('pa');
		expect(variableIn('$PA', 'posix')).toBe('PA');
		expect(variableIn('%', 'cmd')).toBe('');
		expect(variableIn('PA', 'posix')).toBeUndefined();
		expect(keys(path, 'echo $env:PA')).toBe('TH ');
		expect(keys(path, 'echo %PA', 'cmd')).toBe('TH% ');
		expect(keys(path, 'echo $PA', 'posix')).toBe('TH ');
	});
});

describe('fromSource', () => {
	test('tells the kind of each thing', () => {
		expect(
			fromSource('basic:files', [
				{ kind: 'folder', value: 'src' },
				{ kind: 'file', value: 'a' },
			]).map(({ kind }) => kind),
		).toStrictEqual(['folder', 'file']);
	});
});

describe('readOwn', () => {
	test('reads what a person writes, and leaves out what it does not understand', () => {
		const own = readOwn('deploy', {
			args: 7,
			options: ['--dry', { name: ['-e', '--env'], values: ['qa', 'prod', 1] }],
			subcommands: ['up', { description: 'Undo', name: 'down' }, { name: 'a b' }],
		});
		const place = placeOf('deploy', own, []) as Place;

		expect(values(fromSpec(place, ''))).toStrictEqual([
			'up',
			'down',
			'--dry',
			'--env',
		]);
		expect(
			values(fromSpec(placeOf('deploy', own, ['--env']) as Place, '')),
		).toStrictEqual(['qa', 'prod']);
		expect(readOwn('x', null).s).toStrictEqual([]);
	});
});
