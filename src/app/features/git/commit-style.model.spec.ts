import { describe, expect, test } from 'vitest';
import { type Pane } from '../workspace/tabs.model.ts';
import {
	commitAgents,
	commitRequest,
	emojiOf,
	handedMessage,
	parseSubject,
	pickCommitAgent,
	styleProblem,
	withPrefix,
} from './commit-style.model.ts';

const pane = (id: string, cwd: string, extra: Partial<Pane> = {}): Pane => ({
	id,
	cwd,
	kind: 'terminal',
	launch: { args: [], command: 'claude' },
	title: `Agent ${id}`,
	agent: {
		harnessId: 'h',
		id: `agent-${id}`,
		providerId: 'claude',
		reportsState: true,
	},
	...extra,
});

describe('commit style', () => {
	test('reads the first line of a message', () => {
		expect(parseSubject('feat(auth) ✨: add the form\n\nbody')).toEqual({
			emoji: '✨',
			isBreaking: false,
			scope: 'auth',
			summary: 'add the form',
			type: 'feat',
		});
		expect(parseSubject('fix 🐛: close it')).toMatchObject({
			emoji: '🐛',
			scope: '',
			type: 'fix',
		});
		expect(parseSubject('refactor(core)!: drop it')).toMatchObject({
			emoji: '',
			isBreaking: true,
			scope: 'core',
		});
		expect(parseSubject('feat:')).toMatchObject({ summary: '' });
		expect(parseSubject('Update the readme')).toBeNull();
		expect(parseSubject('')).toBeNull();
	});

	test('gives a message its prefix and keeps what it says', () => {
		expect(withPrefix('', 'feat', '', 'gitmoji')).toBe('feat ✨: ');
		expect(withPrefix('add the form', 'feat', 'auth', 'gitmoji')).toBe(
			'feat(auth) ✨: add the form',
		);
		expect(
			withPrefix('feat(auth) ✨: add it\n\nWhy.', 'fix', '', 'gitmoji'),
		).toBe('fix 🐛: add it\n\nWhy.');
		expect(withPrefix('fix!: drop it', 'refactor', 'a b', 'plain')).toBe(
			'refactor(a-b)!: drop it',
		);
		expect(withPrefix('docs 📝: say it', 'docs', 'api', 'plain')).toBe(
			'docs(api): say it',
		);
	});

	test('tells what a message lacks', () => {
		expect(styleProblem('', 'gitmoji')).toBeUndefined();
		expect(
			styleProblem('feat(ui) ✨: add tabs', 'gitmoji'),
		).toBeUndefined();
		expect(styleProblem('refactor ♻️: move it', 'gitmoji')).toBeUndefined();
		expect(styleProblem('feat(ui): add tabs', 'plain')).toBeUndefined();
		expect(styleProblem('Update the readme', 'gitmoji')).toBe('format');
		expect(styleProblem('wip 🚧: half of it', 'gitmoji')).toBe('type');
		expect(styleProblem('feat ✨: ', 'gitmoji')).toBe('summary');
		expect(styleProblem('feat(ui): add tabs', 'gitmoji')).toBe('emoji');
		expect(styleProblem('feat 🐛: add tabs', 'gitmoji')).toBe('emoji');
		expect(styleProblem('feat ✨: add tabs', 'plain')).toBe('emoji');
		expect(styleProblem(`fix 🐛: ${'x'.repeat(70)}`, 'gitmoji')).toBe(
			'long',
		);
	});

	test('every type has its emoji', () => {
		expect(emojiOf('chore')).toBe('🔧');
		expect(emojiOf('wip')).toBeUndefined();
	});

	test('the request to an agent is one line that names the marks', () => {
		const request = commitRequest('gitmoji', 'D:\\repos\\my app');

		expect(request).not.toMatch(/[\n\r]/u);
		expect(request).toContain('<commit-message>');
		expect(request).toContain('</commit-message>');
		expect(request).toContain('feat ✨');
		expect(request).toContain('Do not commit');
		expect(commitRequest('plain', '/r')).not.toContain('✨');
	});

	test('what an agent hands over gets the emoji it lacks', () => {
		expect(handedMessage('feat(ui): add tabs\n\nWhy.', 'gitmoji')).toBe(
			'feat(ui) ✨: add tabs\n\nWhy.',
		);
		expect(handedMessage('feat(ui) ✨: add tabs', 'plain')).toBe(
			'feat(ui): add tabs',
		);
		expect(handedMessage(' Update it \n', 'gitmoji')).toBe('Update it');
	});
});

describe('the agent a message is asked of', () => {
	const activity = {
		'agent-a': 'idle',
		'agent-b': 'idle',
		'agent-c': 'working',
		'agent-d': 'waiting',
		'agent-e': 'idle',
	} as const;
	const panes = [
		pane('a', 'D:/repos/app'),
		pane('b', 'D:\\repos\\app\\packages\\api'),
		pane('c', 'D:/repos/app'),
		pane('d', 'D:/repos/app'),
		pane('e', 'D:/repos/application'),
		pane('f', 'D:/repos/app', { exitCode: 0 }),
	];
	const agents = commitAgents(panes, activity, 'D:/repos/app');

	test('one that works or asks something is not free', () => {
		expect(
			agents.map(({ paneId, isFree, isHere }) => [
				paneId,
				isFree,
				isHere,
			]),
		).toEqual([
			['a', true, true],
			['b', true, true],
			['c', false, true],
			['d', false, true],
			['e', true, false],
		]);
	});

	test('the last used among the ones of the repository is picked', () => {
		expect(pickCommitAgent(agents, [])?.paneId).toBe('a');
		expect(pickCommitAgent(agents, ['e', 'c', 'b', 'a'])?.paneId).toBe('b');
		expect(
			pickCommitAgent(commitAgents(panes, activity, 'D:/other'), ['a']),
		).toBeUndefined();
	});

	test('an agent that does not tell what it does is never free', () => {
		const silent = pane('s', '/r', {
			agent: {
				harnessId: 'h',
				id: 'agent-s',
				providerId: 'x',
				reportsState: false,
			},
		});

		expect(commitAgents([silent], {}, '/r')[0]).toMatchObject({
			isFree: false,
			isHere: true,
		});
	});
});
