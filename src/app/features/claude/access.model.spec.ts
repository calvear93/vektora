import { describe, expect, test } from 'vitest';
import { type ClaudeRule, type RuleKind } from '../../ipc/ipc.model.ts';
import {
	entryMode,
	hasRules,
	isBroad,
	isRule,
	NO_ACCESS,
	shownRules,
	withRules,
} from './access.model.ts';

const rule = (kind: RuleKind, text: string): ClaudeRule => ({
	file: 'settings.json',
	kind,
	rule: text,
	scope: 'user',
});

describe('a rule', () => {
	test.each([
		['Bash', true],
		['Bash(git log *)', true],
		['mcp__github__*', true],
		['WebFetch(domain:example.com)', true],
		['', false],
		['Bash(', false],
		['rm -rf', false],
	])('%s is one: %s', (text, isOne) => {
		expect(isRule(text)).toBe(isOne);
	});

	test.each([
		['Bash', true],
		['Bash(*)', true],
		['Bash(:*)', true],
		['WebFetch(domain:*)', true],
		['mcp__*', true],
		['Bash(git *)', false],
		['Read', false],
		['mcp__github', false],
	])('%s lets much through: %s', (text, isWide) => {
		expect(isBroad(text)).toBe(isWide);
	});
});

describe('the rules together', () => {
	test('what forbids goes first and always wins', () => {
		const rules = shownRules(
			[
				rule('allow', 'Bash(git push *)'),
				rule('allow', 'Read'),
				rule('ask', 'mcp__github__create_issue'),
				rule('deny', 'mcp__github'),
			],
			{ ...NO_ACCESS, allow: ['Bash'], deny: ['Bash(*)'] },
		);

		expect(
			rules.map(({ beatenBy, kind, rule: text, scope }) => [
				kind,
				text,
				scope,
				beatenBy,
			]),
		).toStrictEqual([
			['deny', 'Bash(*)', 'vektora', null],
			['deny', 'mcp__github', 'user', null],
			['ask', 'mcp__github__create_issue', 'user', 'deny'],
			['allow', 'Bash', 'vektora', 'deny'],
			['allow', 'Bash(git push *)', 'user', 'deny'],
			['allow', 'Read', 'user', null],
		]);
		expect(rules.filter(({ isBroad: isWide }) => isWide)).toHaveLength(1);
	});

	test('a narrow one that forbids leaves the rest of the tool', () => {
		const [, allowed] = shownRules([
			rule('deny', 'Bash(rm *)'),
			rule('allow', 'Bash(git *)'),
		]);

		expect(allowed.beatenBy).toBeNull();
	});
});

describe('the settings of a project', () => {
	const access = {
		...NO_ACCESS,
		allow: ['Read', 'Bash(git *)'],
		folders: ['../docs'],
		mode: 'plan',
	};

	test('take the rules and keep all they had, in its order', () => {
		const text =
			'{\n\t"model": "opus",\n\t"permissions": {\n\t\t"allow": ["Read"]\n\t},\n\t"env": {}\n}\n';

		expect(withRules(text, access)).toBe(
			`${JSON.stringify(
				{
					model: 'opus',
					permissions: {
						allow: ['Read', 'Bash(git *)'],
						additionalDirectories: ['../docs'],
						defaultMode: 'plan',
					},
					env: {},
				},
				null,
				'\t',
			)}\n`,
		);
	});

	test('are made when there are none, and left alone when they are broken', () => {
		expect(JSON.parse(withRules('', access)!)).toHaveProperty(
			'permissions.defaultMode',
			'plan',
		);
		expect(withRules('{ "a": ', access)).toBeNull();
		expect(withRules('[]', access)).toBeNull();
	});

	test('only take what a project can keep', () => {
		expect(hasRules(access)).toBe(true);
		expect(hasRules({ ...NO_ACCESS, servers: ['one'] })).toBe(false);
	});
});

test('a mode is one of the ones offered, by the name it has now', () => {
	expect(entryMode('default')).toBe('manual');
	expect(entryMode('auto')).toBe('auto');
	expect(entryMode('bypassPermissions')).toBeUndefined();
	expect(entryMode('')).toBeUndefined();
	// in the settings of a project it keeps the name it always had
	expect(withRules('', { ...NO_ACCESS, mode: 'manual' })).toContain(
		'"defaultMode": "default"',
	);
});
