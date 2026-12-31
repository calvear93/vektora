import {
	type ClaudeBridge,
	type ClaudeOptions,
	type ClaudePlugin,
	type ClaudeServer,
	type ClaudeView,
} from './ipc.model.ts';

const USER = '~/.claude/settings.json';
const STATE = '~/.claude.json';

const everywhere = (): ClaudeServer[] => [
	{
		file: STATE,
		given: ['Authorization'],
		kind: 'http',
		name: 'tickets',
		scope: 'user',
		state: 'on',
		target: 'https://tickets.example.com/mcp?team=••••',
	},
];

const ofProject = (folder: string): ClaudeServer[] => [
	{
		file: `${folder}/.mcp.json`,
		given: ['DATABASE_URL'],
		kind: 'stdio',
		name: 'database',
		scope: 'project',
		state: 'pending',
		target: 'npx -y @example/database-mcp --read-only',
	},
	{
		file: `${folder}/.mcp.json`,
		given: [],
		kind: 'stdio',
		name: 'docs',
		scope: 'project',
		state: 'on',
		target: 'node tools/docs-server.mjs',
	},
];

/**
 * What Claude is set to, imitated for the preview and the specs: a server and some
 * rules of the person, and others that come with a project.
 *
 * @returns claude bridge
 */
export const createDemoClaude = (): ClaudeBridge => {
	const added: ClaudeServer[] = [];
	const removed = new Set<string>();
	const preview = globalThis as { __vektoraPlugin?: Partial<ClaudePlugin> };
	let isInstalled = false;
	let options: ClaudeOptions = {
		path: '~/.claude/settings.json',
		problem: '',
		stamp: '1',
		values: { cleanupPeriodDays: 30, language: 'español', model: 'opus' },
	};
	const plugin = () => ({
		folder: '~/AppData/Local/vektora/claude-plugin',
		isCurrent: true,
		isEnabled: isInstalled,
		isFound: true,
		isInstalled,
		isOurs: isInstalled,
		problem: '',
		version: '2.1.0 (Claude Code)',
		// what a check says is wrong with it, until it is put right
		...preview.__vektoraPlugin,
	});

	const view = (folder: string | null): ClaudeView => ({
		hasManagedServers: false,
		isLocked: false,
		isTrusted: folder !== null,
		modes: [{ file: USER, scope: 'user', value: 'acceptEdits' }],
		runner: '/opt/vektora/vektora-cli',
		folders: folder
			? [
					{
						file: `${folder}/.claude/settings.json`,
						scope: 'project',
						value: '../shared-docs',
					},
				]
			: [],
		hooks: [
			{
				command: 'node ~/.claude/hooks/check.mjs',
				event: 'PreToolUse',
				file: USER,
				matcher: 'Bash',
				scope: 'user',
			},
		],
		rules: [
			{
				file: USER,
				kind: 'deny',
				rule: 'Read(~/.ssh/**)',
				scope: 'user',
			},
			{
				file: USER,
				kind: 'allow',
				rule: 'Bash(git status)',
				scope: 'user',
			},
			...(folder
				? [
						{
							file: `${folder}/.claude/settings.json`,
							kind: 'ask' as const,
							rule: 'Bash(git push *)',
							scope: 'project' as const,
						},
						{
							file: `${folder}/.claude/settings.local.json`,
							kind: 'allow' as const,
							rule: 'Bash(*)',
							scope: 'local' as const,
						},
					]
				: []),
		],
		servers: [
			...(folder ? ofProject(folder) : []),
			...everywhere(),
			...added.filter(({ scope }) => folder ?? scope === 'user'),
		].filter(({ name, scope }) => !removed.has(`${scope}:${name}`)),
		sources: [
			{ path: USER, problem: '', scope: 'user' },
			...(folder
				? [
						{
							path: `${folder}/.claude/settings.json`,
							problem: '',
							scope: 'project' as const,
						},
						{
							path: `${folder}/.claude/settings.local.json`,
							problem: '',
							scope: 'local' as const,
						},
					]
				: []),
		],
	});

	return {
		options: () => Promise.resolve({ ...options }),
		plugin: () => Promise.resolve(plugin()),
		// as the tool words it: the share a little over what the agents told
		usage: () =>
			Promise.resolve(
				[
					'You are currently using your subscription to power your Claude Code usage',
					'',
					'Current session: 41% used · resets in 2h 10m',
					'Current week (all models): 63% used · resets in 3 days',
					'Current week (Sonnet only): 12% used · resets in 3 days',
				].join('\n'),
			),
		setOptions: (changes, seen) => {
			if (seen !== options.stamp)
				return Promise.reject(
					new Error('the file changed meanwhile: look at it again'),
				);

			options = {
				...options,
				stamp: `${Number(seen) + 1}`,
				values: Object.fromEntries(
					Object.entries({ ...options.values, ...changes }).filter(
						([, value]) => value !== null,
					),
				),
			};

			return Promise.resolve({ ...options });
		},
		view: (folder) => Promise.resolve(view(folder)),
		change: (folder, change) => {
			if (change.type === 'logout') return Promise.resolve('');

			const { name, scope } = change;

			if (change.type === 'remove') {
				removed.add(`${scope}:${name}`);

				return Promise.resolve(`Removed ${name}`);
			}
			if (
				view(folder).servers.some(
					(known) => known.name === name && known.scope === scope,
				)
			)
				return Promise.reject(
					new Error(`MCP server ${name} already exists`),
				);

			const { args, command, env, headers, type, url } = change.server;

			removed.delete(`${scope}:${name}`);
			added.push({
				file: STATE,
				given: Object.keys(env ?? headers ?? {}),
				kind: String(type ?? 'stdio'),
				name,
				scope,
				state: scope === 'project' ? 'pending' : 'on',
				target: String(
					url ?? [command, ...((args as string[]) ?? [])].join(' '),
				),
			});

			return Promise.resolve(`Added ${name}`);
		},
		commands: () =>
			Promise.resolve([
				{
					argumentHint: '[branch]',
					description: 'Reviews the changes of a branch',
					featured: false,
					name: 'review',
					provider: 'claude',
				},
				{
					argumentHint: '',
					description: 'Writes the notes of a release',
					featured: false,
					name: 'release-notes',
					provider: 'claude',
				},
			]),
		account: (accountId) =>
			Promise.resolve({
				email: accountId ? '' : 'ana@example.com',
				isIn: !accountId,
				overrides: [],
				plan: accountId ? '' : 'max',
			}),
		pluginChange: (install) => {
			isInstalled = install;
			delete preview.__vektoraPlugin;

			return Promise.resolve(plugin());
		},
		wearTheme: (theme) => {
			// what a check reads: the theme its agents would be drawn with
			(
				globalThis as { __vektoraClaudeTheme?: unknown }
			).__vektoraClaudeTheme = theme;

			return Promise.resolve();
		},
		test: (_, name) =>
			Promise.resolve(
				name === 'tickets'
					? { isOk: false, status: 'Needs authentication' }
					: { isOk: true, status: 'Connected' },
			),
	};
};
