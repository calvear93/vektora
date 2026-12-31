/*
 * What is known of the programs Fig says nothing of, and of the commands of the shells.
 */
import { type Spec, type SpecArg, type SpecOption } from './spec.model.ts';

/** Options written as `-c, --continue`, with the values one takes after a space. */
const options = (
	list: Readonly<Record<string, SpecArg | string | undefined>>,
): SpecOption[] =>
	Object.entries(list).map(([names, value]) => ({
		a:
			value === undefined
				? []
				: [typeof value === 'string' ? { v: value.split(' ') } : value],
		n: names.split(', '),
	}));

const commands = (
	names: string,
	inner: Readonly<Record<string, Partial<Spec>>> = {},
): Spec[] =>
	names.split(' ').map((name) => ({ n: [name], ...inner[name] }));

const FILES: SpecArg = { r: true, t: 'files' };
const FOLDERS: SpecArg = { r: true, t: 'folders' };
const TEXT: SpecArg = { n: 'text' };

const claude: Spec = {
	a: [{ n: 'prompt' }],
	n: ['claude'],
	o: options({
		'-c, --continue': undefined,
		'-r, --resume': { n: 'session', q: true },
		'--model': 'opus sonnet haiku fable default',
		'--permission-mode': 'default acceptEdits plan auto dontAsk bypassPermissions',
		'--effort': 'low medium high xhigh max',
		'-p, --print': undefined,
		'--add-dir': FOLDERS,
		'--agent': TEXT,
		'--allowed-tools': TEXT,
		'--disallowed-tools': TEXT,
		'--append-system-prompt': TEXT,
		'--system-prompt': TEXT,
		'--fallback-model': 'sonnet haiku opus',
		'--fork-session': undefined,
		'--from-pr': { n: 'number', q: true },
		'--input-format': 'text stream-json',
		'--output-format': 'text json stream-json',
		'--mcp-config': FILES,
		'--strict-mcp-config': undefined,
		'--settings': FILES,
		'--plugin-dir': FOLDERS,
		'--session-id': TEXT,
		'-n, --name': TEXT,
		'-w, --worktree': { n: 'name', q: true },
		'--ide': undefined,
		'--chrome': undefined,
		'--verbose': undefined,
		'-d, --debug': { n: 'filter', q: true },
		'-v, --version': undefined,
		'-h, --help': undefined,
	}),
	s: commands('agents auth doctor install mcp plugin setup-token update', {
		auth: { s: commands('login logout status') },
		mcp: {
			s: commands('add add-json get list remove reset-project-choices serve', {
				add: {
					o: options({
						'-s, --scope': 'local user project',
						'-t, --transport': 'stdio sse http',
						'-e, --env': TEXT,
						'-H, --header': TEXT,
					}),
				},
			}),
		},
		plugin: {
			s: commands(
				'install uninstall enable disable list update validate marketplace',
				{ marketplace: { s: commands('add list remove update') } },
			),
		},
	}),
};

/** What most groups of `az` can do; what each one adds is found with its own help. */
const AZ_VERBS = 'list show create update delete';
const AZ: Readonly<Record<string, string>> = {
	account: 'list show set clear list-locations get-access-token management-group',
	acr: `${AZ_VERBS} login build repository credential import`,
	ad: 'app group sp user signed-in-user',
	aks: `${AZ_VERBS} get-credentials get-versions browse start stop scale upgrade nodepool`,
	apim: `${AZ_VERBS} api product`,
	appconfig: `${AZ_VERBS} kv feature credential`,
	appservice: 'plan list-locations',
	artifacts: 'universal',
	bicep: 'build install upgrade version decompile',
	boards: 'query work-item area iteration',
	config: 'get set unset',
	container: `${AZ_VERBS} logs exec attach start stop`,
	containerapp: `${AZ_VERBS} up logs revision env secret ingress`,
	cosmosdb: `${AZ_VERBS} keys sql mongodb`,
	deployment: 'group sub tenant mg',
	devops: 'configure invoke login logout project service-endpoint team user',
	eventhubs: 'namespace eventhub',
	extension: 'add list remove show update list-available',
	functionapp: `${AZ_VERBS} start stop restart config deployment keys log`,
	group: `${AZ_VERBS} exists export wait`,
	identity: AZ_VERBS,
	interactive: '',
	keyvault: `${AZ_VERBS} secret key certificate network-rule`,
	login: '',
	logout: '',
	monitor: 'activity-log alert app-insights log-analytics metrics diagnostic-settings',
	network: 'vnet nsg public-ip private-endpoint private-dns dns application-gateway lb nic',
	pipelines: 'list show run runs build release variable variable-group',
	policy: 'assignment definition state',
	postgres: 'flexible-server',
	provider: 'list register show unregister',
	redis: AZ_VERBS,
	repos: 'list show create delete pr policy ref import',
	resource: `${AZ_VERBS} tag move`,
	rest: '',
	role: 'assignment definition',
	servicebus: 'namespace queue topic',
	sql: 'server db mi elastic-pool',
	staticwebapp: `${AZ_VERBS} appsettings environment secrets`,
	storage: 'account blob container file share queue table',
	tag: AZ_VERBS,
	upgrade: '',
	version: '',
	vm: `${AZ_VERBS} start stop restart deallocate list-ip-addresses run-command`,
	webapp: `${AZ_VERBS} start stop restart up log config deployment ssh`,
};

const az: Spec = {
	n: ['az'],
	o: options({
		'-g, --resource-group': { n: 'group' },
		'-n, --name': TEXT,
		'--subscription': { n: 'subscription' },
		'-o, --output': 'table json jsonc tsv yaml yamlc none',
		'--query': TEXT,
		'-l, --location': 'brazilsouth chilecentral eastus eastus2 westus2 westeurope northeurope',
		'--only-show-errors': undefined,
		'--debug': undefined,
		'--verbose': undefined,
		'-h, --help': undefined,
	}).map((option) => ({ ...option, p: true })),
	s: Object.entries(AZ).map(([name, verbs]) => ({
		n: [name],
		s: verbs ? commands(verbs) : [],
	})),
};

const winget: Spec = {
	n: ['winget'],
	o: options({ '--info': undefined, '--version': undefined }),
	s: commands(
		'install upgrade search list show uninstall source export import pin settings repair download',
		{
			import: { a: [FILES] },
			install: {
				a: [{ n: 'package' }],
				o: options({
					'--id': TEXT,
					'-e, --exact': undefined,
					'-s, --source': 'winget msstore',
					'--scope': 'user machine',
					'-h, --silent': undefined,
					'-v, --version': TEXT,
					'--accept-package-agreements': undefined,
				}),
			},
			source: { s: commands('add list update remove reset') },
			upgrade: {
				a: [{ n: 'package' }],
				o: options({
					'--all': undefined,
					'--id': TEXT,
					'--include-unknown': undefined,
					'-h, --silent': undefined,
				}),
			},
		},
	),
};

const scoop: Spec = {
	n: ['scoop'],
	s: commands(
		'install update uninstall list search info status bucket cleanup cache hold unhold home prefix reset which checkup export import',
		{ bucket: { s: commands('add list known rm') } },
	),
};

const wsl: Spec = {
	n: ['wsl'],
	o: options({
		'-d, --distribution': { n: 'distro' },
		'-l, --list': undefined,
		'-v, --verbose': undefined,
		'--shutdown': undefined,
		'-t, --terminate': { n: 'distro' },
		'-s, --set-default': { n: 'distro' },
		'--status': undefined,
		'--update': undefined,
		'--install': undefined,
		'-u, --user': TEXT,
		'--cd': FOLDERS,
		'-e, --exec': { c: true },
		'--export': { n: 'distro' },
		'--import': TEXT,
		'--unregister': { n: 'distro' },
		'--version': undefined,
	}),
};

/** The programs of this file, by name. */
export const SMALL: Readonly<Record<string, Spec>> = {
	az,
	claude,
	scoop,
	winget,
	wsl,
};

const of = (names: string, arg: SpecArg): [string, Spec][] =>
	names.split(' ').map((name) => [name, { a: [arg], n: [name] }]);

/** The commands of the shells that take folders, or files. */
export const SHELL: Readonly<Record<string, Spec>> = Object.fromEntries([
	...of('cd chdir pushd rmdir rd set-location sl push-location', FOLDERS),
	...of(
		'ls dir cat type less more head tail rm del erase copy cp move mv ren touch code get-content gc get-childitem gci remove-item ri copy-item cpi move-item mi invoke-item ii start explorer notepad vim nvim nano grep rg . source',
		FILES,
	),
]);

/** What a shell has of its own that a person writes most, for the first word. */
export const BUILT_IN: Readonly<Record<'cmd' | 'posix' | 'powershell', string>> =
	{
		cmd: 'cd dir copy move del type cls set echo mkdir rmdir ren start',
		posix: 'cd ls cat cp mv rm mkdir rmdir echo export source alias history clear pwd which touch',
		powershell:
			'cd ls cat cp mv rm mkdir echo clear pwd Get-ChildItem Get-Content Set-Location Get-Process Stop-Process Get-Service Get-Command Get-Help Select-String Where-Object ForEach-Object Test-Path New-Item Remove-Item',
	};

/** What some programs take that Fig finds out by running them. */
export const VALUES: readonly [
	program: RegExp,
	arg: RegExp,
	values: readonly string[],
][] = [
	[
		/^kubectl$/u,
		/type/iu,
		'pods deployments services nodes namespaces configmaps secrets ingresses jobs cronjobs statefulsets daemonsets events persistentvolumeclaims replicasets'.split(
			' ',
		),
	],
];
