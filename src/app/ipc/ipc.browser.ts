import { createDemoBrowser } from './browser.demo.ts';
import { createDemoSpelling } from './spelling.demo.ts';
import { runRegex } from '../features/regex/regex.run.ts';
import { type toast } from '#libs/ui-core';
import { FORMER_LAYOUT } from '../layout/layout.model.ts';
import { createDemoAsks } from './asks.demo.ts';
import { createDemoClaude } from './claude.demo.ts';
import { createDemoData } from './data.demo.ts';
import { createDemoExports } from './exports.demo.ts';
import { createDemoDrive } from './drive.demo.ts';
import { createDemoEditor } from './editor.demo.ts';
import { createDemoFiles } from './files.demo.ts';
import {
	createDemoHistory,
	createDemoPrompts,
	onDemoAnswer,
	sayDemoPrompt,
} from './history.demo.ts';
import { createDemoGit } from './git.demo.ts';
import {
	type AgentActivity,
	type AgentPanel,
	type AgentState,
	type AppRequest,
	type Config,
	type EditorProfile,
	type FileDrop,
	type Harness,
	type HarnessRoot,
	type Ipc,
	type PtyExit,
	type SpawnOptions,
	type Trouble,
	type Verdict,
	type WrittenMessage,
} from './ipc.model.ts';
import { type AgentSession, type AgentUsage } from './ipc.model.ts';
import { createDemoCompletion } from './completion.demo.ts';
import { createDemoKernels } from './kernels.demo.ts';
import { createDemoPages } from './pages.demo.ts';
import { createDemoRuntime } from './runtime.demo.ts';
import { createDemoSchedule } from './schedule.demo.ts';
import { createDemoSecrets } from './secrets.demo.ts';
import { createDemoVault } from './vault.demo.ts';
import { createDemoTools } from './tools.demo.ts';
import { type DemoPicker, demoPicker } from './picker.demo.ts';

/*
 * The core, imitated in a plain browser: `bun run dev` without the Tauri shell, the
 * browser checks and the specs. Its terminals run a tiny demo shell that echoes what
 * is typed; settings live in memory.
 */

const PROMPT =
	'\u001B[38;5;111mvektora-demo\u001B[0m \u001B[2m>\u001B[0m \u001B]133;B\u0007';
/** Where the terminals of the preview are. */
const DEMO_ROOT = '~/projects/api';
const ENTER = '\r';
const BACKSPACE = '\u007F';
const CONTROL_C = '\u0003';

/**
 * What an agent of the preview tells of the usage: numbers to look at.
 *
 * @returns the usage
 */
const demoUsage = (): Omit<AgentUsage, 'id'> => {
	const now = Math.round(Date.now() / 1000);

	return {
		context: 18,
		cost: 0.84,
		model: 'Sonnet 5.6',
		session: 'Fix the login',
		limits: [
			{ id: 'five_hour', percent: 37.4, resetsAt: now + 2.7 * 3600 },
			{ id: 'seven_day', percent: 81, resetsAt: now + 3 * 86_400 },
			{ id: 'seven_day_fable', percent: 92, resetsAt: now + 3 * 86_400 },
		],
		pullRequest: {
			number: 128,
			state: 'pending',
			url: 'https://example.com/pull/128',
		},
	};
};

/** The shortcuts the app ships, for the preview. */
const KEYBINDINGS: Record<string, string> = {
	answerNext: 'mod+shift+y',
	closePane: 'mod+shift+w',
	compose: 'mod+g',
	copy: 'mod+shift+c',
	formatDocument: 'shift+alt+f',
	goToFile: 'mod+p',
	openRecent: 'mod+r',
	findText: 'mod+shift+f',
	findAgents: 'mod+alt+i',
	goBack: 'mod+alt+arrowleft',
	goForward: 'mod+alt+arrowright',
	toggleChanges: 'mod+alt+c',
	toggleAuthors: 'mod+alt+b',
	nextChange: 'alt+f3',
	previousChange: 'shift+alt+f3',
	duplicate: 'mod+d',
	fieldSelectAll: 'mod+a',
	fieldUndo: 'mod+z',
	nextMatch: 'mod+alt+d',
	formatHere: 'mod+alt+f',
	newTab: 'mod+shift+t',
	newAgent: 'mod+shift+n',
	nextAgent: 'mod+shift+j',
	goToTab1: 'alt+1',
	goToTab2: 'alt+2',
	goToTab3: 'alt+3',
	goToTab4: 'alt+4',
	goToTab5: 'alt+5',
	goToTab6: 'alt+6',
	goToTab7: 'alt+7',
	goToTab8: 'alt+8',
	goToTab9: 'alt+9',
	nextTab: 'alt+arrowdown',
	nextTabAcross: 'alt+arrowright',
	palette: 'mod+shift+p',
	paste: 'mod+shift+v',
	previousTab: 'alt+arrowup',
	previousTabAcross: 'alt+arrowleft',
	switchTab: 'ctrl+tab',
	switchTabBack: 'ctrl+shift+tab',
	prompts: 'mod+shift+r',
	quickOpen: 'mod+shift+k',
	reopenTab: 'mod+shift+u',
	scrollToEnd: 'alt+end',
	complete: 'ctrl+ ',
	settings: 'mod+,',
	split: 'mod+shift+d',
	tellAgent: 'alt+k',
	toggleAgents: 'mod+shift+a',
	toggleBottomBar: 'mod+shift+l',
	toggleData: 'mod+shift+x',
	toggleFiles: 'mod+shift+e',
	toggleGit: 'mod+shift+g',
	toggleHttp: 'mod+shift+h',
	toggleLeftBar: 'mod+shift+b',
	zoomIn: 'mod+=',
	zoomOut: 'mod+-',
	zoomPane: 'mod+shift+m',
	zoomReset: 'mod+0',
};

/**
 * The settings a browser starts with: those of the app on a Windows machine.
 *
 * @returns the settings
 */
export const createBrowserConfig = (): Config => ({
	flows: [],
	harnessOverrides: {},
	harnessRoots: [],
	spelling: {
		agents: false,
		code: false,
		commit: true,
		enabled: true,
		languages: ['es', 'en'],
		prose: true,
	},
	data: {
		jdbc: {
			drivers: {},
			engines: [],
			java: '',
			memoryMegabytes: 256,
			sources: [
				{
					id: 'central',
					isOn: true,
					name: 'Maven Central',
					url: 'https://repo1.maven.org/maven2',
					user: '',
				},
			],
		},
		export: {
			atOnce: 2,
			folder: '',
			format: 'csv',
			pageRows: 0,
			pageSeconds: 120,
			presets: [],
			retries: 5,
			strategy: 'auto',
		},
		confirmProduction: true,
		cellKilobytes: 64,
		connectSeconds: 30,
		dates: 'iso',
		nullText: 'NULL',
		pageRows: 200,
		defaultFilter: '',
		filterOf: {},
		filters: [],
		groupByKind: true,
		hideSystem: true,
		idleMinutes: 10,
		readOnly: true,
		reconnect: true,
		statementSeconds: 300,
	},
	suggest: {
		color: true,
		editor: true,
		mentionGit: true,
		mentionOpen: true,
		mentions: true,
		mentionTables: true,
		origin: true,
		panel: true,
		snippets: true,
		style: 'jetbrains',
		words: true,
	},
	editor: {
		activeLine: true,
		anchors: false,
		anchorWords: ['TODO', 'FIXME', 'NOTE', 'HACK', 'ANCHOR'],
		authorColumn: false,
		authorInLine: false,
		colorSwatches: false,
		foldRemoved: true,
		cursorBlink: 'blink',
		cursorStyle: 'bar',
		cursorWidth: 1.2,
		fontFamily: '',
		fontLigatures: true,
		fontSize: 13.5,
		fontWeight: 400,
		inlineChanges: false,
		insertFinalNewline: false,
		letterSpacing: 0,
		lineHeight: 1.6,
		paddingTop: 12,
		trimFinalNewlines: false,
		trimTrailingWhitespace: false,
		wrapIndent: 'none',
		indentGuides: false,
		lineNumbers: true,
		nesting: 'vscode',
		rainbowBrackets: false,
		rainbowColumns: false,
		tabSize: 4,
		wrap: false,
	},
	history: { days: 30, enabled: true, timeline: 'detail', versions: 50 },
	pinnedHarnesses: [],
	folderLooks: [],
	scaffoldPath: '',
	schedule: { autostart: false, keepInTray: false },
	shellOrder: [],
	agents: {
		accounts: [],
		access: {},
		alerts: {
			flash: true,
			notify: false,
			sound: false,
			subagents: 'quiet',
			subagentSound: true,
			terminals: true,
		},
		approvedTools: {},
		avatarInClaude: true,
		avatarInTerminal: true,
		avatarMotion: 'steady',
		cardsMargin: 32,
		cardsPadding: 'normal',
		keepPrompts: true,
		openWith: 'claude',
		pinPrompt: false,
		servers: {},
		shellAfterExit: true,
		starts: {},
		startWith: {},
		surveys: 'notice',
		typeThrough: true,
		usageMinutes: 5,
		integration: {
			cards: true,
			drives: false,
			editor: false,
			enabled: false,
		},
		look: {
			calm: false,
			clearGround: false,
			followTheme: true,
			hideFolder: false,
			hideTips: false,
			themeColors: false,
		},
	},
	git: {
		commitPrompt: '',
		commitStyle: 'gitmoji',
		look: 'text',
		mergeProposals: false,
		sensitiveBranches: ['main', 'master', 'develop', 'release/*'],
		trustedRepositories: [],
	},
	http: {
		activeEnvironment: 'dev',
		variables: { version: 'v1' },
		environments: [
			{ name: 'dev', variables: { host: 'dev.example.com' } },
			{ name: 'qa', variables: { host: 'qa.example.com' } },
		],
	},
	keybindings: KEYBINDINGS,
	providers: [
		{
			id: 'claude',
			askMode: 'manual',
			command: 'claude',
			commandsDir: '.claude/commands',
			detectArgs: ['--version'],
			disabled: false,
			effortArgs: ['--effort', '{effort}'],
			efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
			env: {},
			folderArgs: ['--add-dir', '{folder}'],
			headlessArgs: ['-p', '{prompt}'],
			headlessParser: 'claude-stream-json',
			installHint: 'https://code.claude.com/docs/en/setup',
			instructionsArgs: ['--append-system-prompt', '{instructions}'],
			interactiveArgs: [],
			label: 'Claude',
			liveActions: ['/compact', '/plan', '/clear'],
			liveEffort: '/effort {effort}',
			liveFast: '/fast {fast}',
			liveModeKeys: '\u001B[Z',
			liveModel: '/model {model}',
			modelArgs: ['--model', '{model}'],
			models: ['haiku', 'sonnet', 'opus', 'fable'],
			permissionArgs: ['--permission-mode', '{mode}'],
			promptArgs: ['{prompt}'],
			resumeArgs: ['--resume', '{session}'],
			statusHooks: 'claude',
			toolsArgs: ['--allowedTools', '{tools}'],
		},
	],
	shells: [
		{
			id: 'pwsh',
			args: ['-NoLogo'],
			color: '',
			command: 'pwsh.exe',
			cwd: '',
			disabled: false,
			env: {},
			icon: '',
			label: 'PowerShell',
		},
		{
			id: 'cmd',
			args: [],
			color: '',
			command: 'cmd.exe',
			cwd: '',
			disabled: false,
			env: {},
			icon: '',
			label: 'Command Prompt',
		},
	],
	strategies: [
		{
			id: 'prompt',
			cwd: '{newDir}',
			disabled: false,
			label: 'Describe it',
			prompt: 'builtin:meta-prompt',
			provider: '',
			template: 'builtin:minimal-harness',
			description:
				'Say what the agent is for; the AI tool writes its harness.',
		},
		{
			id: 'harness-factory',
			cwd: '{scaffoldPath}',
			disabled: false,
			label: 'Harness factory',
			prompt: '/create-harness {description}',
			provider: '',
			template: '',
			description:
				'Run the /create-harness command of your scaffold repository.',
		},
	],
	tasks: [
		{
			id: 'morning',
			providerId: 'claude',
			cron: '0 9 * * 1-5',
			enabled: true,
			environment: '',
			harness: '~/harnesses/AI.Harness.Incidents',
			name: 'Morning incidents',
			notify: true,
			permissionMode: '',
			prompt: '/harness-start list',
			timeoutMinutes: 30,
		},
	],
	terminal: {
		copyOnSelect: false,
		cursorBlink: true,
		cursorStyle: 'block',
		defaultShell: '',
		fontLigatures: false,
		fontSize: 14,
		fontWeight: 'normal',
		fontWeightBold: 'bold',
		letterSpacing: 0,
		lineHeight: 1.2,
		longCommandSeconds: 10,
		claudeField: true,
		claudeOffers: true,
		commandTools: true,
		linkOnClick: false,
		linkPaths: true,
		pasteImages: true,
		programCopies: true,
		readableColors: true,
		renderer: 'dom',
		scrollback: 5000,
		scrollSpeed: 1,
		recentKey: 'always',
		shellIntegration: true,
		completion: {
			acceptRight: true,
			acceptTab: true,
			enabled: true,
			ghost: true,
			list: true,
			modules: {},
			paths: true,
			remember: true,
			whileTyping: true,
		},
		fontFamily:
			'CaskaydiaCove Nerd Font, CaskaydiaMono Nerd Font, JetBrainsMono Nerd Font, MesloLGS NF, Cascadia Mono, Cascadia Code, Consolas, Menlo, monospace',
	},
	window: {
		agentTabIcon: true,
		claudeTabIcon: false,
		keepTabLook: false,
		backdrop: 'none',
		backdropContent: false,
		backdropTransparency: 40,
		menuTransparency: 28,
		menuIcons: 'always',
		style: 'flat',
		confirmClose: 'running',
		contentPadding: 8,
		contentZoom: 1,
		controls: 'auto',
		explorer: {
			arrows: 'chevron',
			folders: 'pack',
			guides: 'hover',
			icons: 'symbols',
			rows: 'roomy',
			selection: 'card',
			status: 'badge',
			tint: true,
		},
		filesTools: 'hover',
		fontFamily: '',
		rail: { autoHide: false, collapsed: false, hidden: [] },
		statusBar: {
			claude: 'problem',
			folder: false,
			memory: 'together',
			zoom: 'always',
		},
		switcher: {
			doing: true,
			folder: true,
			icon: 'medium',
			style: 'tiles',
		},
		toolOrders: {},
		railHover: true,
		railOffered: false,
		restoreTabs: true,
		sharedGpuProcess: false,
		scrollbars: 'auto',
		openLinks: 'outside',
		smoothScroll: 'system',
		surface: 'islands',
		tabNudge: true,
		tabs: 'rail',
		terminalTabIcon: false,
		themeDark: '',
		themeLight: '',
		transparency: 'full',
		zoom: 1,
		layout: {
			bottom: [],
			left: ['files', 'git', 'http', 'data'],
			right: ['agents'],
		},
	},
});

interface DemoSession {
	line: string;
	/** A list of Claude that is open in it. */
	picker?: DemoPicker;
	send: (text: string) => void;
}

/**
 * The bridge of a plain browser.
 *
 * @param initial - the settings it starts with
 *
 * @returns the bridge
 */
/** The harnesses of the preview, shown once a folder of harnesses is set. */
const DEMO_HARNESSES: Harness[] = [
	{
		id: '~/harnesses/AI.Harness.Incidents',
		avatar: '',
		color: '',
		icon: '',
		isRoot: false,
		mark: '',
		name: 'Incidents',
		panel: null,
		path: '~/harnesses/AI.Harness.Incidents',
		root: '',
		shortcuts: [],
		commands: [
			{
				argumentHint: '<mode> [id]',
				description: 'Start the harness in one of its modes',
				featured: true,
				name: 'harness-start',
				provider: 'claude',
			},
			{
				argumentHint: '',
				description: 'Sync the repository of the harness',
				featured: false,
				name: 'git:sync',
				provider: 'claude',
			},
		],
		description:
			'Follows incidents from the first report to their closing note.',
	},
	{
		id: '~/harnesses/AI.Harness.Reviews',
		avatar: '',
		color: '',
		commands: [],
		description: 'Reviews pull requests and keeps a page of what it found.',
		icon: '',
		isRoot: false,
		mark: '',
		name: 'Reviews',
		panel: { file: 'board/index.html', title: 'Review board', url: '' },
		path: '~/harnesses/AI.Harness.Reviews',
		root: '',
		shortcuts: [],
	},
];

/** What a folder that ends in `many` also holds, to see a long list. */
const MANY_HARNESSES: Harness[] = Array.from({ length: 38 }, (_, index) => {
	const name = `Area ${String(index + 1).padStart(2, '0')}`;

	return {
		...DEMO_HARNESSES[1]!,
		id: `~/harnesses/AI.Harness.${name}`,
		description: `Looks after ${name}.`,
		name,
		panel: null,
		path: `~/harnesses/AI.Harness.${name}`,
	};
});

/** The icon every program of the preview has: a square of one colour. */
const DEMO_PROGRAM_ICON = `data:image/svg+xml,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="10" fill="#d946ef"/></svg>',
)}`;

/**
 * What the core would find in the folders of the settings: a folder called `empty`
 * holds nothing, one called as a harness is one itself, and the first of the others
 * holds the harnesses of the preview.
 *
 * @param roots - the folders of the settings
 * @param created - the harnesses created in this preview
 *
 * @returns the harnesses
 */
const demoHarnesses = (
	roots: readonly HarnessRoot[],
	created: readonly Harness[],
): Harness[] => {
	const isAlone = ({ path }: HarnessRoot) =>
		/AI\.Harness\.[^/]+$/u.test(path);
	const folder = roots.find(
		(root) => !isAlone(root) && !root.path.endsWith('empty'),
	);

	return [
		...(folder
			? [
					...DEMO_HARNESSES,
					...created,
					...(folder.path.endsWith('many') ? MANY_HARNESSES : []),
				].map((harness) => ({
					...harness,
					root: folder.path,
					shortcuts: [],
				}))
			: []),
		...roots.filter(isAlone).map(({ path }): Harness => ({
			id: path,
			avatar: '',
			color: '',
			commands: [],
			description: 'A harness that is a folder of the settings itself.',
			icon: '',
			isRoot: true,
			mark: '',
			name: path.split('/').at(-1)!,
			panel: null,
			path,
			root: path,
			shortcuts: [],
		})),
	];
};

/** The page the panel of the preview shows. */
const DEMO_PANEL_URL = `data:text/html,${encodeURIComponent(
	'<body style="font:14px system-ui;padding:16px"><h1>Review board</h1><p id="state">3 findings</p></body>',
)}`;

/** What an agent of the preview says it is doing, and when, after it starts. */
const DEMO_ACTIVITY: [number, AgentActivity, string?][] = [
	[600, 'working', 'Read'],
	[1300, 'working', 'Edit'],
	[2000, 'waiting'],
	[3600, 'idle'],
];

export const createBrowserIpc = (initial = createBrowserConfig()): Ipc => {
	const encoder = new TextEncoder();
	// what the preview says is kept of what was pasted, until it is dropped
	let pasted = { bytes: 1_480_000, count: 3 };
	const files = createDemoFiles();
	let explorer = {
		canBeModern: true,
		classic: true,
		modern: false,
		needsCertificate: true,
	};
	const sessions = new Map<number, DemoSession>();
	const exitHandlers = new Set<(exit: PtyExit) => void>();
	const stateHandlers = new Set<(state: AgentState) => void>();
	/** How many times what each job wrote was looked at. */
	const demoLooks = new Map<string, number>();
	const verdictHandlers = new Set<(verdict: Verdict) => void>();
	const commitHandlers = new Set<(written: WrittenMessage) => void>();
	const sessionHandlers = new Set<(session: AgentSession) => void>();
	const usageHandlers = new Set<(usage: AgentUsage) => void>();
	// the agent of each terminal of the preview, to answer what it is asked
	const agentOfPty = new Map<number, string>();
	const runtime = createDemoRuntime();
	// how many times a step of the preview was started, by its name
	const stepStarts = new Map<string, number>();

	// The agent of a step of the preview says how it went after a moment. Its prompt
	// can ask for what a check needs to see: `demo:fail` fails the first time,
	// `demo:silent` ends its turn with no verdict.
	const stepVerdict = (id: string, title: string, prompt: string) => {
		const starts = (stepStarts.get(title) ?? 0) + 1;

		stepStarts.set(title, starts);

		setTimeout(() => {
			if (prompt.includes('demo:silent')) {
				for (const handler of stateHandlers)
					handler({ id, state: 'idle' });

				return;
			}

			const fails = prompt.includes('demo:fail') && starts === 1;

			for (const handler of verdictHandlers)
				handler({
					id,
					ok: !fails,
					text: fails
						? `${title}: two tests fail`
						: `${title}: done in the preview`,
				});
		}, 900);
	};
	const panelHandlers = new Set<(panel: AgentPanel) => void>();
	// the harnesses created in this preview
	const created: Harness[] = [];
	// where the checks read that the preview was closed: a page cannot close itself
	const preview = globalThis as {
		/** What the app and each terminal take, in megabytes; made up when it is not said. */
		__vektoraMemory?: { app: number; session: number };
		__vektoraClosed?: boolean;
		__vektoraToast?: typeof toast;
		/** What reached each process, in order. */
		__vektoraTyped?: string[];
		__vektoraAsk?: (request: AppRequest) => void;
		__vektoraConfig?: () => Config;
		__vektoraDrop?: (drop: FileDrop) => void;
		/** What a click on a notice of the system does. */
		__vektoraShowPane?: (paneId: string) => void;
		/** Has the last agent that started say something. */
		__vektoraSpawned?: string[];
	__vektoraAgentSays?: (told: Omit<AgentState, 'id'>) => void;
	};
	const asked: AppRequest[] = [];
	// the terminals of the preview that run something: `work` starts it, Ctrl+C ends it
	const busy = new Set<number>();
	const closeHandlers = new Set<() => void>();
	let agentCount = 0;
	const query = new URLSearchParams(
		typeof location === 'undefined' ? '' : location.search,
	);
	// `?tabs=side` starts the preview with the tabs there, chosen already, and the
	// views where they were before the rail of icons
	const tabs = query.get('tabs');
	const before = query.get('before');
	let config: Config =
		tabs || before
			? {
					...initial,
					window: {
						...initial.window,
						layout: tabs ? FORMER_LAYOUT : initial.window.layout,
						railOffered: Boolean(tabs),
						tabs: tabs ?? before ?? initial.window.tabs,
					},
				}
			: initial;
	/** The colour themes of the person, by id: what their files hold. */
	const themes = new Map<string, string>();
	/** What went wrong with how it is drawn. */
	const troubles: Trouble[] = [];
	let nextId = 0;
	/** The pane of the last terminal that was opened. */
	let lastPane: string | undefined;

	// where the checks read what the preview kept of its settings
	preview.__vektoraConfig = () => config;
	// and where they ask for a toast of any tone
	preview.__vektoraToast = (...said) => {
		// brought when it is asked for: the kit is not read because of a check
		void import('#libs/ui-core').then((kit) => kit.toast(...said));

		return 0;
	};

	const exit = (id: number, code: number) => {
		busy.delete(id);
		if (!sessions.delete(id)) return;
		for (const handler of exitHandlers) handler({ id, code });
	};

	const run = (id: number, session: DemoSession) => {
		const command = session.line.trim();

		session.line = '';
		session.send('\r\n');

		// what is sent to an agent is something it was asked
		const agent = agentOfPty.get(id);

		session.picker = agent ? demoPicker(command) : undefined;
		if (session.picker) return session.send(session.picker.draw());
		if (agent && command) sayDemoPrompt(agent, command);
		if (command === 'exit') return exit(id, 0);
		// one that ends badly stays to be read, and can be started again
		if (/^exit \d+$/u.test(command))
			return exit(id, Number(command.slice(5)));
		if (command === 'work') {
			busy.add(id);

			return session.send('working, until Ctrl+C\r\n');
		}
		// a shell that says where it is
		if (command.startsWith('cd '))
			session.send(`\u001B]9;9;${command.slice(3)}\u0007`);
		// a command that ended, as a shell that marks them tells it
		if (command.startsWith('done '))
			session.send(`\u001B]133;D;${command.slice(5)}\u0007`);
		// the title a program gives its terminal, as Claude does to say what it is at
		if (command.startsWith('title '))
			session.send(`\u001B]0;${command.slice(6)}\u0007`);
		// the model Claude goes to by itself, said under its prompt
		if (command.startsWith('switched '))
			return session.send(
				[
					'─'.repeat(60),
					'❯ ',
					'─'.repeat(60),
					`  ⚠ switched to ${command.slice(9)} after a flagged message · /model`,
				].join('\r\n'),
			);
		// what Claude Code asks by itself, with a list in the place of its box
		if (command === 'switch-model')
			return session.send(
				[
					'\u001B]0;✳ Claude Code\u0007\u001B[2J\u001B[H● Hello there.',
					'▔'.repeat(60),
					'  Switch model?',
					'  Your next response will be slower and use more tokens',
					'',
					'  This conversation is cached for the current model.',
					'',
					'  ❯ 1. Yes, switch to Haiku 5.5',
					'    2. No, go back',
					'',
					'  enter to confirm · esc to cancel',
				].join('\r\n'),
			);
		if (command === 'create-file')
			return session.send(
				[
					'\u001B]0;✳ Claude Code\u0007\u001B[2J\u001B[H● Write(accesos.mac)',
					'─'.repeat(60),
					' ..\\qa-lectura\\accesos.mac',
					' Do you want to create accesos.mac?',
					' ❯ 1. Yes',
					'   2. Yes, and always allow access to qa-lectura for this',
					'      session (shift+tab)',
					'   3. No',
					'',
					' tab to amend · esc to cancel',
				].join('\r\n'),
			);
		// what Claude asks of itself now and then, over its box
		if (command === 'survey')
			return session.send(
				[
					'● How is Claude doing this session? (optional)',
					'  1: Bad    2: Fine   3: Good   0: Dismiss',
					'',
					'─'.repeat(60),
					'❯ ',
					'─'.repeat(60),
				].join('\r\n'),
			);
		// a quote and a table, as Claude draws them
		if (command === 'quote')
			session.send(
				[
					'\r\n\u001B[2m▎\u001B[22m One row of a quote',
					'\u001B[2m▎\u001B[22m and the next',
					'\u001B[2m▎\u001B[22m and the last',
					'┌─────┬─────┐',
					'│ one │ two │',
					'├─────┼─────┤',
					'│ 1   │ 2   │',
					'└─────┴─────┘\r\n',
				].join('\r\n'),
			);
		// a version manager: the shell has another Node from now on
		if (command.startsWith('use ')) {
			runtime.use(id, command.slice(4));
			session.send('\u001B]133;D;0\u0007');
		}
		// a long history, now or a moment later, and a program that draws it all again
		const long = /^(?:lines|redraw|slowly) (?<count>\d+)$/u.exec(command);

		if (long) {
			const lines = Array.from(
				{ length: Number(long.groups?.count) },
				(_, index) => `row ${index + 1}\r\n`,
			).join('');
			const start = command.startsWith('redraw')
				? '\u001B[2J\u001B[3J\u001B[H'
				: '';

			if (command.startsWith('lines')) session.send(lines);
			else setTimeout(() => session.send(start + lines), 1500);
		}
		// a text its program selected and copied by itself, as Claude does
		if (command.startsWith('copy '))
			session.send(
				`\u001B]52;c;${btoa(command.slice(5))}\u0007copied\r\n`,
			);
		// what tools write: files, a table, a JSON, and a command that fails
		// what Claude says under its box of what it has in the background
		if (command === 'shells')
			session.send(
				`${'─'.repeat(40)}\r\n ⏵⏵ auto mode on · 2 shells\r\n`,
			);
		if (command === 'files')
			session.send(
				'docs/guide.md:3:1 - error TS2339\r\nsrc/gone.ts:9 is not there\r\n',
			);
		if (command === 'table')
			session.send(
				' id | name\r\n----+------\r\n  1 | Ana\r\n  2 | Eva\r\n(2 rows)\r\n\r\n',
			);
		if (command === 'json') session.send('{"name":"api","tags":["a","b"]}\r\n');
		if (/^(?:fail|files|json|table)$/u.test(command))
			return session.send(
				`\u001B]133;D;${command === 'fail' ? 3 : 0}\u0007${PROMPT}`,
			);
		// a link marked as one, and an address that is only written
		if (command === 'links')
			session.send(
				'\u001B]8;;https://example.com/marked\u001B\\MARKED\u001B]8;;\u001B\\\r\nhttps://example.com/written\r\n\u001B]8;;https://example.com/both\u001B\\\u001B[4mhttps://example.com/both\u001B[24m\u001B]8;;\u001B\\\r\n\u001B[4mhttps://example.com/underlined\u001B[24m\r\n',
			);
		// the same, a moment later: time to look elsewhere
		if (command.startsWith('later '))
			setTimeout(
				() => session.send(`\u001B]9;${command.slice(6)}\u0007`),
				1500,
			);
		// what a program would send to be noticed: a bell, or a notice
		if (command === 'bell') session.send('\u0007');
		if (command.startsWith('notify '))
			session.send(`\u001B]9;${command.slice(7)}\u0007`);
		if (command) session.send(`you typed: ${command}\r\n`);
		session.send(PROMPT);
	};

	const type = (id: number, session: DemoSession, key: string) => {
		if (session.picker) {
			const { isOver, said } = session.picker.take(key);

			if (!isOver) return session.send(session.picker.draw());

			session.picker = undefined;

			return session.send(`\u001B[2J\u001B[H${said}\r\n${PROMPT}`);
		}
		if (key === ENTER) return run(id, session);
		if (key === CONTROL_C) {
			session.line = '';
			busy.delete(id);

			return session.send(`^C\r\n${PROMPT}`);
		}
		if (key === BACKSPACE) {
			if (!session.line) return;
			session.line = session.line.slice(0, -1);

			return session.send('\b \b');
		}
		// escape sequences (arrows, function keys) have no meaning for the demo shell
		if (key < ' ') return;

		session.line += key;
		session.send(key);
	};

	return {
		files,
		pages: createDemoPages(files, query.get('pages')),
		schedule: createDemoSchedule(() => config.tasks),
		...createDemoSecrets(() => config.http),
		asks: createDemoAsks(() => lastPane),
		claude: createDemoClaude(),
		data: createDemoData(),
		exports: createDemoExports(),
		drive: createDemoDrive(() => lastPane),
		editor: createDemoEditor(() => lastPane),
		git: createDemoGit(),
		vault: createDemoVault(() => 2),
		history: createDemoHistory(files),
		prompts: createDemoPrompts(),
		spelling: createDemoSpelling(),
		browser: createDemoBrowser(),
		// the engine of the browser in the place of the one of the system
		regex: {
			run: (ask) =>
				Promise.resolve(
					runRegex({ ...ask, flags: ask.flags.replace('x', '') }),
				),
			version: () => Promise.resolve('72.1'),
		},
		kernels: createDemoKernels(),
		...createDemoCompletion(),
		ptyRuntime: runtime.of,
		tools: createDemoTools(() => config.agents.approvedTools),
		// and a check asks what the tray would (`__vektoraAsk`)
		requests: {
			take: () => Promise.resolve(asked.splice(0)),
			onAsked: (handler) => {
				const ask = (request: AppRequest) => {
					asked.push(request);
					handler();
				};

				preview.__vektoraAsk = ask;

				// the one that stops listening may not be the last that started
				return Promise.resolve(() => {
					if (preview.__vektoraAsk === ask)
						preview.__vektoraAsk = undefined;
				});
			},
		},
		window: {
			label: 'main',
			at: () => Promise.resolve('main'),
			claim: () => Promise.resolve(null),
			list: () => Promise.resolve(['main']),
			minimize: () => Promise.resolve(),
			onChanged: () => Promise.resolve(() => undefined),
			setTheme: () => Promise.resolve(),
			show: () => Promise.resolve(),
			isMaximized: () => Promise.resolve(false),
			toggleMaximize: () => Promise.resolve(),
			close: () => {
				// as the real window does: it asks whoever listens, and closes
				// by itself when no one does
				if (closeHandlers.size === 0) preview.__vektoraClosed = true;
				for (const handler of closeHandlers) handler();

				return Promise.resolve();
			},
			destroy: () => {
				preview.__vektoraClosed = true;

				return Promise.resolve();
			},
			onCloseRequested: (handler) => {
				closeHandlers.add(handler);

				return Promise.resolve(() => closeHandlers.delete(handler));
			},
			// a check drops what a file manager would (`__vektoraDrop`)
			onFileDrop: (handler) => {
				preview.__vektoraDrop = handler;

				return Promise.resolve(() => {
					if (preview.__vektoraDrop === handler)
						preview.__vektoraDrop = undefined;
				});
			},
			setZoom: (factor) => {
				document.documentElement.style.zoom = String(factor);

				return Promise.resolve();
			},
		},
		// a page in a browser has no task bar to blink in
		agentAlert: () => Promise.resolve(),
		agentEnd: () => Promise.resolve(),
		// it writes a line each time it is looked at
		agentJobOutput: (_id, job) => {
			const line = (demoLooks.get(job) ?? 0) + 1;

			demoLooks.set(job, line);

			return Promise.resolve({
				isCut: false,
				path: `~/jobs/${job}.output`,
				text: Array.from(
					{ length: line },
					(_, at) => `line ${at + 1} of ${job}\n`,
				).join(''),
			});
		},
		configGet: () => Promise.resolve(structuredClone(config)),
		// the preview has no dialog of the system: it answers with a folder of its own
		filePick: () => Promise.resolve(String.raw`C:\certs\ca.pem`),
		folderPick: () => Promise.resolve('C:/projects/picked'),
		onAgentPanelChanged: () => Promise.resolve(() => undefined),
		// the preview is one page: it has no other window to give a tab to
		onConfigChanged: () => Promise.resolve(() => undefined),
		onTabAdopt: () => Promise.resolve(() => undefined),
		onTabHover: () => Promise.resolve(() => undefined),
		panelOpen: () => Promise.resolve(),
		ptyAttach: () => Promise.reject(new Error('no other window here')),
		ptyCwd: () => Promise.resolve('~/projects/api'),
		ptyAck: () => Promise.resolve(),
		ptyDetach: () => Promise.reject(new Error('no other window here')),
		ptyResize: () => Promise.resolve(),
		recentAgentsSet: () => Promise.resolve(),
		sessionLoad: () => Promise.resolve(null),
		sessionSave: () => Promise.resolve(),
		sessionsBusy: () => Promise.resolve([...busy]),
		tabHover: () => Promise.resolve(null),
		pictureSave: () => Promise.resolve(true),
		themeExport: () => Promise.resolve(true),
		workspaceReset: () => Promise.resolve(),
		agentCreate: ({ description, name, root }, providerId) => {
			if (created.some((harness) => harness.name === name))
				return Promise.reject(new Error(`${name} already exists`));

			const path = `${root}/${name}`;

			created.push({
				id: path,
				avatar: '',
				color: '',
				commands: [],
				description,
				icon: '',
				isRoot: false,
				mark: '',
				name,
				panel: null,
				path,
				root: '',
				shortcuts: [],
			});

			return Promise.resolve({
				id: `demo-agent-${++agentCount}`,
				args: [description],
				command: providerId,
				cwd: path,
				env: { VEKTORA_DEMO_AGENT: `demo-agent-${agentCount}` },
				panel: null,
				panelError: '',
				mode: '',
				reportsState: true,
				title: name,
			});
		},
		agentPrepare: ({
			harnessId,
			mode,
			providerId,
			prompt,
			resume,
			step,
		}) => {
			const harness =
				[
					...DEMO_HARNESSES,
					...demoHarnesses(config.harnessRoots, created),
				].find(({ id }) => id === harnessId) ??
				// a step with no harness works in the folder of its flow
				(step?.folder
					? { name: step.title, panel: undefined, path: step.folder }
					: /[/\\]/u.test(harnessId)
						? {
								name: harnessId.split(/[/\\]/u).at(-1) ?? '',
								panel: undefined,
								path: harnessId,
							}
						: undefined);

			if (!harness) return Promise.reject(new Error('unknown harness'));

			const id = `demo-agent-${++agentCount}`;
			const entry =
				mode ?? config.agents.access[harness.path]?.mode ?? '';
			const own = config.agents.starts[harness.path];
			const usual = config.agents.startWith[providerId];
			const start = {
				effort: own?.effort || usual?.effort,
				model: own?.model || usual?.model,
			};

			if (step) {
				stepVerdict(id, step.title, prompt ?? '');

				return Promise.resolve({
					id,
					args: prompt ? [prompt] : [],
					mode: '',
					command: providerId,
					cwd: harness.path,
					env: { VEKTORA_DEMO_AGENT: id },
					panel: null,
					panelError: '',
					reportsState: true,
					title: step.title || harness.name,
				});
			}

			// what the last agent says from then on, for the checks to have it say
			preview.__vektoraAgentSays = (told) => {
				for (const handler of stateHandlers) handler({ id, ...told });
			};

			for (const [after, state, detail] of DEMO_ACTIVITY)
				setTimeout(() => {
					for (const handler of stateHandlers)
						handler({ id, detail, state });
				}, after);

			return Promise.resolve({
				id,
				args: [
					...(start.model ? ['--model', start.model] : []),
					...(start.effort ? ['--effort', start.effort] : []),
					...(entry ? ['--permission-mode', entry] : []),
					...(prompt ? [prompt] : []),
				],
				mode: entry,
				command: providerId,
				cwd: harness.path,
				env: { VEKTORA_DEMO_AGENT: id },
				panelError: '',
				reportsState: true,
				title: harness.name,
				panel: harness.panel
					? {
							external: false,
							title: harness.panel.title,
							url: DEMO_PANEL_URL,
						}
					: null,
			});
		},
		systemInfo: () =>
			Promise.resolve({ system: 'Windows 11 (26100)', webview: '143.0' }),
		configInfo: () =>
			Promise.resolve({
				error: null,
				// `?before=top` shows it as a window of someone that had it before
				isNew: !new URLSearchParams(location.search).has('before'),
				defaults: createBrowserConfig(),
				keybindings: KEYBINDINGS,
				path: '(browser preview: settings are not saved)',
				platform: 'browser',
				version: '0.0.0-preview',
				smoothScroll: initial.window.smoothScroll,
				// `?backdrop=mica` shows the preview as a window of a material would be
				backdrop:
					new URLSearchParams(location.search).get('backdrop') ??
					'none',
			}),
		configSet: (next) => {
			config = structuredClone(next);

			return Promise.resolve(structuredClone(config));
		},
		// in the preview, a path with no extension is a folder
		dropKind: (path) => {
			if (path.startsWith('//') || path.startsWith('\\\\'))
				return Promise.resolve('none');

			return Promise.resolve(
				/\.[0-9a-z]+$/iu.test(path) ? 'file' : 'folder',
			);
		},
		flowCheck: (_folder, command) =>
			new Promise((resolve) => {
				setTimeout(
					() =>
						resolve(
							command.includes('fail')
								? { ok: false, output: '1 test failed' }
								: { ok: true, output: 'all green' },
						),
					400,
				);
			}),
		flowStepHeadless: ({ prompt, step }) => {
			const agentId = `demo-agent-${++agentCount}`;

			stepVerdict(agentId, step.title, prompt);

			return Promise.resolve({ agentId, runId: `demo-run-${agentId}` });
		},
		// what a browser has on most machines: it cannot list the fonts installed
		fontsList: () =>
			Promise.resolve([
				{ monospace: false, name: 'Arial' },
				{ monospace: true, name: 'Cascadia Code' },
				{ monospace: true, name: 'Consolas' },
				{ monospace: true, name: 'Courier New' },
				{ monospace: false, name: 'Georgia' },
				{ monospace: false, name: 'Segoe UI' },
			]),
		harnessList: () =>
			Promise.resolve(
				demoHarnesses(config.harnessRoots, created).map((harness) => ({
					...harness,
					// what the person chose goes before what the harness says
					...(config.harnessOverrides[harness.id] as
						Partial<Harness> | undefined),
				})),
			),
		onAgentCommitMessage: (handler) => {
			commitHandlers.add(handler);

			return Promise.resolve(() => commitHandlers.delete(handler));
		},
		onAgentPanel: (handler) => {
			panelHandlers.add(handler);

			return Promise.resolve(() => panelHandlers.delete(handler));
		},
		onAgentSession: (handler) => {
			sessionHandlers.add(handler);

			return Promise.resolve(() => sessionHandlers.delete(handler));
		},
		onAgentState: (handler) => {
			stateHandlers.add(handler);

			return Promise.resolve(() => stateHandlers.delete(handler));
		},
		onAgentAnswer: onDemoAnswer,
		onAgentUsage: (handler) => {
			usageHandlers.add(handler);

			return Promise.resolve(() => usageHandlers.delete(handler));
		},
		onAgentVerdict: (handler) => {
			verdictHandlers.add(handler);

			return Promise.resolve(() => verdictHandlers.delete(handler));
		},
		onPtyExit: (handler) => {
			exitHandlers.add(handler);

			return Promise.resolve(() => exitHandlers.delete(handler));
		},
		onShowPane: (handler) => {
			preview.__vektoraShowPane = handler;

			return Promise.resolve(() => undefined);
		},
		pasteClear: () => {
			pasted = { bytes: 0, count: 0 };

			return Promise.resolve(pasted);
		},
		clipboardFiles: () =>
			Promise.resolve(
				(globalThis as { __vektoraCopied?: string[] })
					.__vektoraCopied ?? [],
			),
		// the preview keeps nothing: it says where the app would have kept it
		pasteImage: (bytes) =>
			Promise.resolve(
				String.raw`C:\Users\demo\AppData\Local\Temp\vektora\paste\paste-demo-${bytes.length}.png`,
			),
		pasteKept: () => Promise.resolve(pasted),
		troubleList: () => Promise.resolve([...troubles]),
		troubleNote: (trouble) => {
			troubles.push(trouble);

			return Promise.resolve();
		},
		performance: () => {
			// made up, but alive: each terminal of the preview takes a little, and
			// one that works takes a processor
			const spent = Math.round(performance.now());

			return Promise.resolve({
				cores: 8,
				app: {
					bytes:
						(preview.__vektoraMemory?.app ??
							132 + 14 * Math.sin(spent / 9000)) *
						1024 *
						1024,
					// it is busier at times
					cpuMs: spent / 12 - 300 * Math.cos(spent / 5000),
					processes: 6,
				},
				sessions: [...sessions.keys()].map((id) => ({
					id,
					bytes:
						(preview.__vektoraMemory?.session ?? 38 + id * 7) *
						1024 *
						1024,
					cpuMs: busy.has(id) ? spent * 0.9 : spent / 200,
					processes: busy.has(id) ? 2 : 1,
				})),
			});
		},
		// what works in the preview is a server
		portsList: () =>
			Promise.resolve([...busy].map((id) => ({ id, port: 5170 + id }))),
		profileIcon: (profileId) =>
			Promise.resolve(
				config.shells.some(({ id }) => id === profileId)
					? DEMO_PROGRAM_ICON
					: null,
			),
		providersStatus: () =>
			Promise.resolve(
				config.providers.map(({ id, installHint, label }) => ({
					id,
					installed: id === 'claude',
					installHint,
					label,
					path: id === 'claude' ? `/usr/local/bin/${id}` : '',
					version: id === 'claude' ? '2.1.0 (Claude Code)' : '',
				})),
			),
		ptyPaths: (_id, words) =>
			Promise.all(
				words.map(async (word) => {
					const path = `${DEMO_ROOT}/${word.replace(/^[ab]\//u, '')}`;

					if (await files.stamp(path)) return { isDir: false, path };

					return files.list(path).then(
						({ length }) =>
							length > 0 ? { isDir: true, path } : null,
						() => null,
					);
				}),
			),
		ptyKill: (id) => {
			exit(id, 1);

			return Promise.resolve();
		},
		ptySpawn: (options: SpawnOptions, onData) => {
			// the shell that waits behind an agent is not one that was opened
			if (
				!document.querySelector(
					`[data-spare-shell] [data-pane="${options.paneId}"]`,
				)
			)
				lastPane = options.paneId;
			// what a check reads: the account each terminal was started with
			(preview.__vektoraSpawned ??= []).push(options.accountId ?? '');
			const id = ++nextId;
			const session: DemoSession = {
				line: '',
				send: (text) => onData(encoder.encode(text)),
			};

			sessions.set(id, session);
			if (options.env?.VEKTORA_DEMO_AGENT) {
				const agent = options.env.VEKTORA_DEMO_AGENT;

				agentOfPty.set(id, agent);
				// what a real tool tells with the hooks of its first turn
				setTimeout(() => {
					for (const handler of sessionHandlers)
						handler({
							id: agent,
							effort: 'medium',
							mode: 'plan',
							model: 'claude-sonnet-5-6',
						});
					for (const handler of usageHandlers)
						handler({ id: agent, ...demoUsage() });
				}, 500);
			}
			// after the caller has the id: a real shell never prints before it exists
			queueMicrotask(() =>
				session.send(
					`\u001B[2mBrowser preview of ${options.command}: a demo shell, not a real one.\u001B[0m\r\n${PROMPT}`,
				),
			);

			return Promise.resolve(id);
		},
		ptyWrite: (id, data) => {
			const session = sessions.get(id);

			if (!session)
				return Promise.reject(
					new Error(`terminal ${id} is not running`),
				);
			// an agent of the preview that is asked for a commit message hands one
			// over after a moment, as a real one does when its turn ends
			const agent = agentOfPty.get(id);

			if (agent && data.includes('<commit-message>')) {
				setTimeout(() => {
					for (const handler of commitHandlers)
						handler({
							id: agent,
							text: 'feat(api) ✨: read a user by its id\n\nAsked of the agent that was open.',
						});
				}, 600);

				return Promise.resolve();
			}

			(preview.__vektoraTyped ??= []).push(data);
			for (const key of data) type(id, session, key);

			return Promise.resolve();
		},
		tabDetach: () =>
			Promise.reject(new Error('The preview has only one window')),
		tabSend: () =>
			Promise.reject(new Error('The preview has only one window')),
		themeRemove: (id) => {
			themes.delete(id);

			return Promise.resolve();
		},
		themeSave: (theme) => {
			themes.set(theme.id, JSON.stringify(theme));

			return Promise.resolve();
		},
		themesList: () =>
			Promise.resolve(
				[...themes].map(([id, source]) => ({ id, source })),
			),
		explorerEntries: () => Promise.resolve({ ...explorer }),
		explorerSet: (entry, wanted) => {
			explorer = { ...explorer, [entry]: wanted };

			return Promise.resolve({ ...explorer });
		},
		configFactory: () => Promise.resolve(createBrowserConfig()),
		vscodeProfiles: () =>
			Promise.resolve<EditorProfile[]>([
				{
					id: '',
					name: '',
					others: 42,
					values: {
						'editor.fontSize': 16,
						'editor.lineHeight': 2.5,
						'editor.wordWrap': 'on',
						'window.zoomLevel': 1,
					},
				},
				{
					id: 'node',
					name: 'Node',
					others: 57,
					values: {
						'editor.fontFamily':
							"'Cascadia Code', 'JetBrainsMono Nerd Font Mono'",
						'editor.fontSize': 16,
						'editor.padding.top': 12,
						'terminal.integrated.cursorStyle': 'underline',
						'terminal.integrated.fontSize': 14,
						'workbench.colorTheme': 'Vercel 2024 Dark',
					},
				},
			]),
		vscodeFonts: () =>
			Promise.resolve({
				fontFamily: 'Cascadia Code, JetBrainsMono Nerd Font Mono',
				fontLigatures: true,
				fontSize: 16,
			}),
	};
};
