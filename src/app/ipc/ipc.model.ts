import {
	type RegexAnswer,
	type RegexAsk,
} from '../features/regex/regex.run.ts';
import {
	type FileBlame,
	type CommitSummary,
	type ChangedFile,
	type Conflict,
	type DiffSource,
	type FileCommit,
	type FileCounts,
	type FileVersions,
	type GitAction,
	type GitBranch,
	type GitCommit,
	type GitStash,
	type GitStatus,
	type GraphCommit,
	type PartTarget,
	type Resolution,
	type Worktree,
} from '../features/git/git.model.ts';

/*
 * What the interface and the Rust core say to each other. The shapes mirror
 * src-tauri/src/config.rs, memory.rs and pty.rs (camelCase on the wire).
 */

/** `outside`: only out of the terminals. */
export type RecentKey = 'always' | 'outside';

export interface TerminalConfig {
	copyOnSelect: boolean;
	cursorBlink: boolean;
	/** `block`, `bar` or `underline`. */
	cursorStyle: string;
	defaultShell: string;
	fontFamily: string;
	/** Joins sequences such as `=>` into one glyph, with a font that has them. */
	fontLigatures: boolean;
	fontSize: number;
	/** `normal`, `bold` or `100` to `900`. */
	fontWeight: string;
	fontWeightBold: string;
	/** Space added between characters, in pixels. */
	letterSpacing: number;
	lineHeight: number;
	/** A command that took this long is news when it ends, in seconds. */
	longCommandSeconds: number;
	/** The box a person writes to Claude in is edited as any other field. */
	claudeField: boolean;
	/** What Claude offers while a file or a command is named is shown in a menu. */
	claudeOffers: boolean;
	/** The files a program names are links. */
	linkPaths: boolean;
	/** Those, and the addresses, open with a click alone, and not with `Ctrl`. */
	linkOnClick: boolean;
	/** What each command wrote is copied, opened or run again from its corner. */
	commandTools: boolean;
	/** Pasting an image keeps it as a file and types its path. */
	pasteImages: boolean;
	/** A program of a terminal may put a text in the clipboard (OSC 52). */
	programCopies: boolean;
	/** Makes the colours of a program readable over the ground of the theme. */
	readableColors: boolean;
	/** `webgl` (the GPU: fastest, more memory) or `dom` (lighter, slower). */
	renderer: string;
	scrollback: number;
	/** How many times the lines of the system each step of the wheel moves. */
	scrollSpeed: number;
	/** Where the shortcut of the last folders is of the app, and not of the program. */
	recentKey: RecentKey;
	shellIntegration: boolean;
	/** What is suggested while a line is written at the prompt of a shell. */
	completion: CompletionConfig;
}

/** A file or a folder that a line of a terminal names. */
export interface NamedPath {
	isDir: boolean;
	path: string;
}

/** How the lists of what can be written next look, and where they come up. */
export interface SuggestConfig {
	/** Whether each kind is told by the colour of its icon. */
	color: boolean;
	/** In the editor of code and the one of queries, while one types. */
	editor: boolean;
	/** Branches and commits after an `@`. */
	mentionGit: boolean;
	/** The tabs that are open, after an `@`. */
	mentionOpen: boolean;
	/** Files and folders after an `@`, where an agent is told something. */
	mentions: boolean;
	/** The names of the tables, after an `@`: never what they hold. */
	mentionTables: boolean;
	/** Whether it says where each thing comes from. */
	origin: boolean;
	/** More of the one that is chosen, beside the list. */
	panel: boolean;
	/** Blocks with places to fill. */
	snippets: boolean;
	/** `jetbrains`, `card`, `compact` or `panel`. */
	style: string;
	/** The words the file already has. */
	words: boolean;
}

/** What a terminal suggests while a line is written. */
export interface CompletionConfig {
	enabled: boolean;
	/** What there is, in a list beside the cursor. */
	list: boolean;
	/** The likeliest, in grey after what is written. */
	ghost: boolean;
	/** While one types; otherwise, only with its key. */
	whileTyping: boolean;
	acceptTab: boolean;
	acceptRight: boolean;
	/** Tab goes through the folders, when there is nothing else for it to take. */
	paths: boolean;
	/** Keeps what is run in each folder, on this computer. */
	remember: boolean;
	/** The modules that are not as they come. */
	modules: Record<string, boolean>;
}

/** Something a line can go on with, as the core finds it (`complete.rs`). */
export interface CompletionOffer {
	value: string;
	note?: string;
	kind?: string;
	at?: string;
}

export interface ShellProfile {
	id: string;
	args: string[];
	/** The colour of its tabs; empty for none. */
	color: string;
	command: string;
	/** The folder it starts in (`~` is the home folder); empty for the app's own. */
	cwd: string;
	disabled: boolean;
	env: Record<string, string>;
	/** The icon of its tabs, by name; empty for the one of a terminal. */
	icon: string;
	label: string;
}

export interface ProviderProfile {
	id: string;
	/**
	 * Arguments that set what a run with no terminal may do without asking; empty
	 * for a tool that has no such modes.
	 */
	/** The mode in which the tool asks before each thing it does, as it names it. */
	askMode: string;
	command: string;
	commandsDir: string;
	detectArgs: string[];
	disabled: boolean;
	effortArgs: string[];
	/** The efforts offered for it; none for a tool that has no such choice. */
	efforts: string[];
	env: Record<string, string>;
	folderArgs: string[];
	headlessArgs: string[];
	headlessParser: string;
	installHint: string;
	instructionsArgs: string[];
	interactiveArgs: string[];
	label: string;
	/** What else can be typed in a session that is open, from the bar under it. */
	liveActions: string[];
	/** What is typed to change how hard it thinks; `{effort}` is replaced. */
	liveEffort: string;
	/** What is typed to turn its fast mode on or off; `{fast}` is replaced. */
	liveFast: string;
	/** The keys that take it to its next mode of permissions. */
	liveModeKeys: string;
	/** What is typed to change its model; `{model}` is replaced. */
	liveModel: string;
	modelArgs: string[];
	/** The models offered for it; none for a tool that has no such choice. */
	models: string[];
	permissionArgs: string[];
	promptArgs: string[];
	/** Arguments that take a session up again; `{session}` is replaced. */
	resumeArgs: string[];
	/** How the tool tells what it is doing: `claude` for its hooks; empty for none. */
	statusHooks: string;
	toolsArgs: string[];
}

/** Agents that work toward one goal, stage after stage. */
export interface Flow {
	id: string;
	/** The AI tool of the steps that name none. */
	providerId: string;
	/** The effort of the steps that name none; the one of the tool when empty. */
	effort: string;
	/** What ends it once its last stage is done. */
	finish: 'command' | 'confirm' | 'steps';
	finishCommand: string;
	/** The folder that is worked on. */
	folder: string;
	/** How many times, in all, it may go back to an earlier step. */
	maxRounds: number;
	/** The model of the steps that name none; the one of the tool when empty. */
	model: string;
	name: string;
	/** One after the other; the steps of a stage run at the same time. */
	stages: FlowStage[];
}

export interface FlowStage {
	/** What lets the flow go on: every step done, or any of them. */
	join: 'all' | 'any';
	steps: FlowStep[];
}

export interface FlowStep {
	id: string;
	providerId: string;
	/** The tools it may use without asking, as its AI tool names them. */
	allowedTools: string[];
	/** The step the flow goes back to when this one fails, for `back`. */
	backTo: string;
	/** The command that checks it, for `command`. */
	check: string;
	color: string;
	/** What makes it done: it says so, a command succeeds, or the person says so. */
	done: 'agent' | 'command' | 'confirm';
	effort: string;
	/** The id of the harness its agent runs from; the folder of the flow when empty. */
	harness: string;
	/** Added to what the harness already tells the agent. */
	instructions: string;
	/** An agent, or a gate: the person is asked before the flow goes on. */
	kind: 'agent' | 'gate';
	/** How many times it may fail before the flow waits for the person. */
	maxLoops: number;
	model: string;
	name: string;
	onFail: 'back' | 'notify' | 'retry';
	permissionMode: string;
	/** What the agent starts from: a command of the harness, or any text. */
	prompt: string;
	/** What a gate asks. */
	question: string;
	runIn: 'headless' | 'tab';
	timeoutMinutes: number;
}

/** What a step asks of the session of its agent, besides its prompt. */
export interface StepRequest {
	effort: string;
	/** The folder the flow works on. */
	folder: string;
	instructions: string;
	model: string;
	permissionMode: string;
	/** The name on its tab. */
	title: string;
	tools: string[];
}

/** How a step went, as its agent tells it. */
export interface Verdict {
	/** The agent that gave it. */
	id: string;
	ok: boolean;
	/** What it did, or why it could not. */
	text: string;
}

/** How the command that checks a step went. */
export interface Checked {
	ok: boolean;
	/** The end of what it printed. */
	output: string;
}

/** A step started with no terminal. */
export interface HeadlessStep {
	agentId: string;
	runId: string;
}

/** A way to create an agent: which tool to start, where, and what to tell it. */
export interface CreationStrategy {
	id: string;
	/** Where the session starts: `{newDir}`, `{scaffoldPath}` or a folder. */
	cwd: string;
	description: string;
	disabled: boolean;
	label: string;
	/** What the session starts from; `builtin:meta-prompt` for the one shipped. */
	prompt: string;
	/** The provider that does the work; the one in use when empty. */
	provider: string;
	/** What the new folder starts with; empty to create nothing. */
	template: string;
}

/** What a person asks for when they create an agent. */
export interface CreationRequest {
	strategyId: string;
	description: string;
	name: string;
	/** The pattern of the folder of harnesses: the new folder follows it. */
	pattern: string;
	/** The folder of harnesses the new one goes in. */
	root: string;
}

export interface HarnessRoot {
	path: string;
	pattern: string;
}

/** How the list of files is drawn, and the icon of a file wherever it is told. */
export interface ExplorerConfig {
	arrows: string;
	folders: string;
	guides: string;
	icons: string;
	rows: string;
	selection: string;
	status: string;
	/** Whether a name takes the colour of what git says of it. */
	tint: boolean;
}

export interface WindowConfig {
	/** Draws the avatar of its agent in the tab of an agent. */
	agentTabIcon: boolean;
	/** The same in the tab of a terminal where the person opened Claude themselves. */
	claudeTabIcon: boolean;
	/** Keeps the look the person gives a tab for its folder, at once. */
	keepTabLook: boolean;
	/**
	 * What the window is made of: `none`, `mica` or `acrylic` (Windows); read when
	 * the app starts.
	 */
	backdrop: string;
	/** How the controls are drawn: `flat` or `raised`. */
	style: string;
	/** Whether terminals and the workspace let that material through too. */
	backdropContent: boolean;
	/** How see-through the material is, of 100. */
	backdropTransparency: number;
	/** How see-through the menus are, of 100, whatever the window is. */
	menuTransparency: number;
	/** When the icons of the menus have the colour of their action: `always`, `hover` or `plain`. */
	menuIcons: string;
	/** When closing asks first: `running`, `always` or `never`. */
	confirmClose: string;
	/** The room around what a terminal or an agent writes, in pixels. */
	contentPadding: number;
	/** The zoom of terminals and documents, over the one of the interface (1 = 100%). */
	contentZoom: number;
	controls: string;
	/** How the list of files is drawn: see `explorer-look.model.ts`. */
	explorer: ExplorerConfig;
	/** When its buttons are seen: `hover`, with the pointer or the keyboard in it, or `always`. */
	filesTools: string;
	/** The font of the interface, as a CSS list; empty for the app's own. */
	fontFamily: string;
	/** Where the views of the side bars live. */
	layout: { bottom: string[]; left: string[]; right: string[] };
	/** The views at the foot of the rail: the ones not shown, and whether they fold. */
	rail: { autoHide?: boolean; collapsed: boolean; hidden: string[] };
	/** How the status bar tells things: see `status-look.model.ts`. */
	statusBar: {
		claude: string;
		folder: boolean;
		memory: string;
		zoom: string;
	};
	/** How the switcher of tabs looks: see `switcher-look.model.ts`. */
	switcher: {
		doing: boolean;
		folder: boolean;
		icon: string;
		style: string;
	};
	/** The order the person gave to the buttons of each bar, by its name; and what is in its menu (`<bar>:menu`). */
	toolOrders: Record<string, string[]>;
	/** Whether the rail of icons opens while the pointer is over it. */
	railHover: boolean;
	/** Whether this person was already given the rail of icons, once. */
	railOffered: boolean;
	/** Opens the terminals of the last run again. */
	restoreTabs: boolean;
	/**
	 * One process less for the web view, and a slower interface; read when the app
	 * starts.
	 */
	sharedGpuProcess: boolean;
	/** How the parts of the window are drawn: `frame` or `islands`. */
	surface: string;
	/** When the scroll bars show: `auto` (under the pointer) or `always`. */
	scrollbars: string;
	/** How a turn of the wheel moves things: `system`, `on` or `off`. */
	smoothScroll: string;
	/** Where links open: `outside`, `inside` or `local`. */
	openLinks: string;
	/** Whether the tab of who wants the person shakes a little, besides blinking. */
	tabNudge: boolean;
	/** Where the tabs are: `rail`, `side` or `top`. */
	tabs: string;
	/** Draws the icon of its program in the tab of a terminal. */
	terminalTabIcon: boolean;
	/** The colour theme while the app is dark, by its id; empty for the app's own. */
	themeDark: string;
	/** The one while it is light. */
	themeLight: string;
	/** How much shows through the surfaces: `full` or `reduced`. */
	transparency: string;
	zoom: number;
}

/** A file of the folder of themes: its text; none when it could not be read. */
export interface ThemeSource {
	id: string;
	source: string | null;
}

/** A colour theme, as the core writes it. */
export interface ThemeFile {
	id: string;
	ansi: Record<string, string>;
	colors: Record<string, string>;
	name: string;
	syntax: Record<string, string>;
	type: string;
}

/** What is changed of how Claude looks; new agents take it. */
export interface ClaudeLook {
	/** It moves less. */
	calm: boolean;
	/** The grounds it paints are dropped. */
	clearGround: boolean;
	/** Its colours are a theme of its own made from the one of the app. */
	followTheme: boolean;
	/** It does not say its folder as it starts. */
	hideFolder: boolean;
	/** It gives no tips while it works. */
	hideTips: boolean;
	/** It is drawn with the sixteen colours of the terminal; wins over `followTheme`. */
	themeColors: boolean;
}

/** A theme of Claude Code: the one of its own it starts from, and what is changed. */
export interface ClaudeTheme {
	base: 'dark' | 'light';
	/** The colours that are changed, each `#rrggbb`, by the name Claude has for it. */
	overrides: Record<string, string>;
}

/** What opens for an agent: Claude at work in its folder, or only a terminal there. */
export type AgentOpening = 'claude' | 'terminal';

/** What a harness adds to the rules of Claude, for the agents of the app only. */
export interface HarnessAccess {
	/** What it does without asking. */
	allow: string[];
	ask: string[];
	deny: string[];
	/** The folders it may use besides its own. */
	folders: string[];
	/** The mode it starts in; empty to leave it to Claude. */
	mode: string;
	/** The servers of the app it is given, by name. */
	servers: string[];
	/** The tools of the person it is given, by the name of their file. */
	tools: string[];
}

/** The parts of the connection with Claude; none works while it is off. */
export interface ClaudeIntegration {
	/** Its permissions, questions and plans are answered in cards too. */
	cards: boolean;
	/** Claude is given tools of the app: they take from its context. */
	drives: boolean;
	/** Claude is told the file on show and what is selected in it. */
	editor: boolean;
	enabled: boolean;
}

/** How the plugin of the app is in Claude. */
export interface ClaudePlugin {
	/** Where its files are, for who wants to read them. */
	folder: string;
	/** Whether its files are the ones of this version, and their program is there. */
	isCurrent: boolean;
	isEnabled: boolean;
	/** Whether there is a Claude here to have it. */
	isFound: boolean;
	isInstalled: boolean;
	/** Whether it is the one of this Vektora, not of another folder. */
	isOurs: boolean;
	/** Why Claude could not be asked, in its words; empty when it was. */
	problem: string;
	/** What Claude says is its version. */
	version: string;
}

/** Something Claude asks the person from a terminal of the app. */
export interface Ask {
	id: string;
	paneId: string;
	/** The agent of its own that asks; empty when it is itself. */
	agent: string;
	/** The folder Claude works in. */
	cwd: string;
	/** What the tool is given. */
	input: Record<string, unknown>;
	/** When it was asked, in milliseconds. */
	since: number;
	/** What Claude offers to allow from now on. */
	suggestions: Array<Record<string, unknown>>;
	/** The tool Claude wants to use. */
	tool: string;
}

/** What the person says to it. */
export type AskAnswer =
	| {
			kind: 'allow';
			/** For what the app is asked to do: allowed for the rest of the session. */
			always?: boolean;
			/** The mode a plan goes on in. */
			mode?: 'acceptEdits' | 'auto' | 'default';
			/** What a plan is approved with: Claude goes on with it in mind. */
			note?: string;
			/** What to allow from now on, by its place among what was suggested. */
			suggestion?: number;
	  }
	| {
			kind: 'edited';
			/** The whole text, as the person left it. */
			text: string;
	  }
	| { answers: Record<string, string>; kind: 'answers' }
	| { kind: 'deny'; message?: string }
	| { kind: 'release' };

/** What Claude asks, and the answers of the person. */
export interface AsksBridge {
	/** Gives an answer; false when it is not waited for any more. */
	answer: (id: string, answer: AskAnswer) => Promise<boolean>;
	/** What waits for the person, the oldest first. */
	list: () => Promise<Ask[]>;
	/** Told when something is asked, answered or gone. */
	onChanged: (handler: () => void) => Promise<() => void>;
}

/** Something Claude wants done in a window: tried first, done, or only written down. */
export interface ToDo {
	id: number;
	/** The terminal it is in. */
	paneId: string;
	input: Record<string, unknown>;
	/** The tool of the app it used. */
	name: string;
	step: 'check' | 'do' | 'done' | 'refused';
}

/** What was done of it. */
export interface DoneToDo {
	/** What Claude is told. */
	text: string;
	/** Whether the person has to look at it each time. */
	isRisky?: boolean;
	/** Where it is, as the person knows it. */
	place?: string;
	/** The whole id of the terminal it is about. */
	target?: string;
}

/** What Claude does in the app. */
export interface DriveBridge {
	/** Answers what was asked: what was done, or why it was not. */
	done: (id: number, told: DoneToDo | { error: string }) => Promise<void>;
	onDo: (handler: (todo: ToDo) => void) => Promise<() => void>;
	/** The whole path of a file of a folder; it fails when it may not be shown. */
	path: (dir: string, path: string) => Promise<string>;
}

/** The app as the editor of the Claudes that connect to it. */
export interface EditorBridge {
	/** The terminals whose Claude is connected. */
	connected: () => Promise<string[]>;
	/** Told of them each time one comes or goes. */
	onChanged: (handler: (panes: string[]) => void) => Promise<() => void>;
	/**
	 * Tells some terminals what the person looks at; with nothing, takes it back. Gives
	 * the ones that were told: a file with secrets, or of another folder, is told to
	 * nobody.
	 */
	seen: (
		readers: Array<{ paneId: string; folder: string }>,
		seen: {
			end: [number, number];
			path: string;
			start: [number, number];
			text: string;
		} | null,
	) => Promise<string[]>;
}

/** Another account of Claude: a folder of its own, where Claude keeps all of it. */
export interface ClaudeAccount {
	id: string;
	/** The colour it is told by: one of the tabs. */
	color: string;
	/** The folder of its sign in, its settings and its history. */
	configDir: string;
	label: string;
}

/** Who is signed in to an account, as Claude says it. */
export interface AccountStatus {
	email: string;
	isIn: boolean;
	/** The plan, in its words. */
	plan: string;
	/** Variables of the system that take the place of any sign in. */
	overrides: string[];
}

export interface AgentsConfig {
	/** The accounts of Claude besides the main one. */
	accounts: ClaudeAccount[];
	/** What the agents of each harness may do, by its folder. */
	access: Record<string, HarnessAccess>;
	/** How the person is told of an agent that wants them while they look elsewhere. */
	alerts: AgentAlerts;
	/** The tools the person said yes to: the hash of the code of each, by its file. */
	approvedTools: Record<string, string>;
	/** Also over a terminal where the person opened Claude themselves; not on its tab. */
	avatarInClaude: boolean;
	avatarInTerminal: boolean;
	/** How the avatars, the signs of the tabs and the loaders move: `screen`, `steady` (sixty times a second) or `still`. */
	avatarMotion: string;
	/** Where Claude asks how it is doing: `notice`, `terminal` or `off`. */
	surveys: string;
	/** The room at the sides of what Claude asks: `tight`, `normal` or `wide`. */
	cardsPadding: string;
	/** That room in pixels, when it is `custom`. */
	cardsMargin: number;
	/** What connects Claude to the app. */
	integration: ClaudeIntegration;
	/** Keeps on this computer what the person asks the agents. */
	keepPrompts: boolean;
	/** What is changed of how Claude looks in the agents of the app. */
	look: ClaudeLook;
	/** What opening an agent does when nothing else is said. */
	openWith: AgentOpening;
	/** Leaves the last thing asked in sight, over the terminal of its agent. */
	pinPrompt: boolean;
	/** MCP servers of the app, by name: only a harness that asks is given one. */
	servers: Record<string, Record<string, unknown>>;
	/** Leaves a shell in the tab of an agent whose tool ended well, and not closes it. */
	shellAfterExit: boolean;
	/** What is opened in a folder starts with, by the folder; it goes before `startWith`. */
	starts: Record<string, FolderStart>;
	/** What new agents are started with, by provider; empty is left to the tool. */
	startWith: Record<string, StartWith>;
	/** Sends to the terminal what is written with the keyboard on nothing to write in. */
	typeThrough: boolean;
	/** How often Claude is asked for its usage, in minutes; 0 for never. */
	usageMinutes: number;
}

/** The versions of the files that are kept on this computer, apart from Git. */
/** How files are read and written in the app. */
/** «Open with Vektora» in the file manager of Windows, as it is now. */
export interface ExplorerEntries {
	/** Whether the first menu of Windows 11 can have it, with this build. */
	canBeModern: boolean;
	/** Whether the classic menu has it, for this Vektora. */
	classic: boolean;
	/** Whether the first menu of Windows 11 has it. */
	modern: boolean;
	/** Whether turning that one on trusts a certificate, which an administrator allows. */
	needsCertificate: boolean;
}

/** A task of `.vscode/tasks.json` that can be run as it is written. */
export interface ProjectTask {
	/** What the command is given, each apart: the shell says how they are written. */
	args: string[];
	/** What it runs: a line of the shell. */
	command: string;
	/** The folder it runs in. */
	cwd: string;
	/** What it sets in the environment of its terminal. */
	env: Record<string, string>;
	label: string;
}

/** The tasks of a project, and the folder they are of. */
export interface ProjectTasks {
	folder: string;
	tasks: ProjectTask[];
}

/** What `.vscode/settings.json` says of the list of files. */
export interface ProjectSettings {
	/** The patterns of `files.exclude` that are on. */
	exclude: string[];
	/** The folder the settings are of. */
	folder: string;
	/** `explorer.fileNesting.enabled`; nothing when the file does not say. */
	nesting: boolean | null;
	nestingExpand: boolean | null;
	/** The files that go under each one, by its pattern. */
	nestingPatterns: Record<string, string>;
}

export interface EditorConfig {
	/** Marks the line the cursor is in. */
	activeLine: boolean;
	/** The words that are marked where a comment has them. */
	anchorWords: string[];
	anchors: boolean;
	/** Says beside the lines who wrote them. */
	authorColumn: boolean;
	/** Says at the end of the line of the cursor who wrote it. */
	authorInLine: boolean;
	/** Shows each colour that is written beside it. */
	colorSwatches: boolean;
	/** `blink`, `smooth` or `solid`. */
	cursorBlink: string;
	/** `bar`, `block` or `underline`. */
	cursorStyle: string;
	/** In pixels. */
	cursorWidth: number;
	/** The font of the code; the one of the terminal when empty. */
	fontFamily: string;
	fontLigatures: boolean;
	/** In pixels. */
	fontSize: number;
	fontWeight: number;
	/** Shows what changed among the lines: what went, too. */
	inlineChanges: boolean;
	/** Ends a text with a line break when it is saved. */
	insertFinalNewline: boolean;
	/** In pixels. */
	letterSpacing: number;
	/** In times the letters. */
	lineHeight: number;
	/** In pixels. */
	paddingTop: number;
	/** Leaves no empty lines at the end of a text when it is saved. */
	trimFinalNewlines: boolean;
	/** Takes the spaces at the end of the lines when a text is saved. */
	trimTrailingWhitespace: boolean;
	/** Where what goes on of a broken line starts: `none` or `same`. */
	wrapIndent: string;
	/** Folds the lines that were taken away, where changes are shown. */
	foldRemoved: boolean;
	/** Draws a line at each level of indentation. */
	indentGuides: boolean;
	lineNumbers: boolean;
	/** Whether the list of files nests some under another: `vscode`, `on` or `off`. */
	nesting: string;
	/** Colours each pair of brackets by how deep it is. */
	rainbowBrackets: boolean;
	/** Gives each column of a CSV a colour of its own. */
	rainbowColumns: boolean;
	/** How many columns a tab takes. */
	tabSize: number;
	/** Breaks the lines that do not fit; prose always is. */
	wrap: boolean;
}

export interface HistoryConfig {
	/** For how many days. */
	days: number;
	enabled: boolean;
	/** How the timeline tells each version: by day and in full, or in a line. */
	timeline: 'compact' | 'detail';
	/** How many of each file: the last ones. */
	versions: number;
}

/** The model and the effort new agents of a provider are started with. */
export interface StartWith {
	effort: string;
	model: string;
}

/** What the agents and the terminals opened in a folder start with; empty is not said. */
export interface FolderStart extends StartWith {
	/** The id of the account of Claude. */
	account: string;
	/** The id of the shell of its terminals. */
	shell: string;
}

/** What the session of an agent runs with, as its tool tells it. */
export interface AgentSession {
	id: string;
	effort: string;
	/** The mode it asks for permissions in. */
	mode: string;
	model: string;
	/** Whether its fast mode is on, when that is known. */
	fast?: boolean | null;
	/** The effort the settings give that model, when the one it is in was not told. */
	savedEffort?: string;
	/** The model it is known to start with, while it did not say which one it has. */
	savedModel?: string;
	/** Whether the person chose its effort in it: it goes along to another model. */
	isEffortPicked?: boolean;
}

/** How much of a limit of the subscription is taken, as the tool tells it. */
export interface UsageLimit {
	/** How the tool calls it: `five_hour`, `seven_day`, and any other it tells of. */
	id: string;
	/** The share taken, from 0 to 100. */
	percent: number;
	/** When it starts again, in seconds since 1970; 0 when it was not told. */
	resetsAt: number;
}

/** What an agent told of the usage: of the whole account, and of its own session. */
export interface AgentUsage {
	id: string;
	/** How full the context of its session is, from 0 to 100, when it is known. */
	context: number | null;
	/** What its session cost, in dollars, as the tool reckons it. */
	cost: number | null;
	/** Empty until the first answer of the agent. */
	limits: UsageLimit[];
	/** The model of its session, by the name a person reads. */
	model: string;
	pullRequest: PullRequest | null;
	/** How its session is called; empty until it is. */
	session: string;
}

/** The pull request of the branch a session works in. */
export interface PullRequest {
	number: number;
	/** `approved`, `pending`, `changes_requested`, `draft`; empty when unknown. */
	state: string;
	url: string;
}

/** The ways an agent that wants the person is told of. */
export type SubagentAlerts = 'all' | 'off' | 'quiet';

export interface AgentAlerts {
	/** Blinks its tab, and the window in the task bar. */
	flash: boolean;
	/** Has the system show a notice when the window is not the one in front. */
	notify: boolean;
	/** Plays a short sound. */
	sound: boolean;
	/** What is told when a subagent ends: nothing, a line in the notices, or all. */
	subagents: SubagentAlerts;
	/** Whether what subagents do plays the sound too: they end, or ask for something. */
	subagentSound: boolean;
	/** Marks the tab of a plain terminal too: a bell, a notice, a long command. */
	terminals: boolean;
}

/** What the system is told of an agent that wants the person. */
export interface AgentAlertRequest {
	/** The pane a click on the notice goes to. */
	paneId: string;
	body: string;
	title: string;
	/** Whether the window asks for attention until it is looked at. */
	urgent: boolean;
}

export interface GitConfig {
	/** What the AI tool is asked for a commit message; empty for the app's own. */
	commitPrompt: string;
	/** How commit messages are written: with the emoji of each type, or without. */
	commitStyle: 'gitmoji' | 'plain';
	/** How the branch and its remote are drawn: with words, or in little room. */
	look: 'compact' | 'text';
	/** Whether an AI tool may be asked, by hand, how to settle a conflict. */
	mergeProposals: boolean;
	/** The branches it is told one is on (`main`, `release/*`); none turns it off. */
	sensitiveBranches: string[];
	/** The repositories whose own programs and hooks git may run. */
	trustedRepositories: string[];
}

/** A place requests are made against, with the values `{{name}}` takes there. */
export interface HttpEnvironment {
	name: string;
	/** Not secrets: a secret is kept in the vault and named `{{secret:NAME}}`. */
	variables: Record<string, string>;
	/** The tokens of OAuth 2 requests may go with here. */
	auth?: OauthConfig[];
}

/**
 * A token of OAuth 2: who gives it and how it is asked for. A request names it with
 * `# @auth oauth2 name`. The token itself never comes to the interface.
 */
export interface OauthConfig {
	clientId: string;
	/** Where the person says yes, in the browser (`authorizationCode`). */
	authorizationUrl: string;
	/** The secret of the client, by its name: `{{secret:NAME}}`. Empty for none. */
	clientSecret: string;
	/** Where the client says who it is. */
	credentialsIn: 'body' | 'header';
	/** Where a code for the person is asked for (`deviceCode`). */
	deviceUrl: string;
	grant: 'authorizationCode' | 'clientCredentials' | 'deviceCode';
	/** The hosts the token may be sent to: a name, or `*.domain`. At least one. */
	hosts: string[];
	name: string;
	/** What else is asked with (`audience`, `resource`). */
	parameters: Record<string, string>;
	/**
	 * Where the browser comes back: `http://127.0.0.1` or `http://localhost`, with a port
	 * and a path. Empty for a port that is free.
	 */
	redirectUrl: string;
	scope: string;
	tokenUrl: string;
}

export interface CookiesConfig {
	/** Whether the cookies of the sites are kept and sent back, while the app is open. */
	enabled: boolean;
	/** Whether they are there the next time, in the store of the system. */
	keep: boolean;
}

/** The proxy requests go by. This machine is always gone to directly. */
export interface ProxyConfig {
	/** The hosts that are gone to directly: a name, or `*.domain`. */
	exclusions: string[];
	/** That of the system, none, or the one written here. */
	mode: 'manual' | 'none' | 'system';
	/** `http://host:port`, `https://…` or `socks5://…`. */
	url: string;
	/** Who asks it; its password is kept with `network.setProxyPassword`. */
	user: string;
}

/** A certificate that says who asks, for a site. */
export interface CertificateConfig {
	/** PEM, or PKCS #12 (`.p12`, `.pfx`). */
	file: string;
	/** The file of its key, when it is another one (PEM). */
	keyFile: string;
	/** `host`, `host:port` or `*.domain`. */
	site: string;
}

export interface NetworkConfig {
	/** The files with authorities that are trusted besides those of this machine. */
	authorities: string[];
	certificates: CertificateConfig[];
	/**
	 * The sites (`host` or `host:port`) whose certificate is not looked at. No secret, no
	 * token and no cookie is ever sent there.
	 */
	insecureSites: string[];
	proxy: ProxyConfig;
}

export interface HttpConfig {
	/** The name of the environment requests use; empty for none. */
	activeEnvironment: string;
	environments: HttpEnvironment[];
	/** The values `{{name}}` takes in every environment that does not say its own. */
	variables: Record<string, string>;
	/** The tokens of every environment that has none of the same name. */
	auth?: OauthConfig[];
	cookies?: CookiesConfig;
	network?: NetworkConfig;
}

/** Something an agent does by itself, on a schedule. Each run spends tokens. */
export interface Task {
	id: string;
	providerId: string;
	/** When it runs: `minute hour day-of-month month day-of-week`. */
	cron: string;
	/** Whether its schedule is followed. */
	enabled: boolean;
	/** The HTTP environment its requests use; empty for the one in use. */
	environment: string;
	/** The folder of the harness the agent runs in. */
	harness: string;
	name: string;
	/** Whether the system tells when a run ends. */
	notify: boolean;
	/** Empty for what the harness allows, `plan` to only read, `acceptEdits`. */
	permissionMode: string;
	/** What the agent is told: a command of the harness or any text. */
	prompt: string;
	/** How long a run may take before it is ended. */
	timeoutMinutes: number;
}

export interface ScheduleConfig {
	/** Starts with the system, in the tray. */
	autostart: boolean;
	/** Stays in the tray when its last window closes, so that tasks keep running. */
	keepInTray: boolean;
}

export type RunStatus =
	'failed' | 'missed' | 'ok' | 'running' | 'skipped' | 'stopped' | 'timeout';

/** How a run of a task went. */
export interface Run {
	id: string;
	taskId: string;
	endedAt: string | null;
	startedAt: string;
	status: RunStatus;
	/** The answer of the agent, or why it gave none. */
	summary: string;
	taskName: string;
	/** How many times it was due and did not run, for one that was missed. */
	times: number;
	trigger: 'flow' | 'manual' | 'schedule';
}

/** A task as the schedule sees it now. */
export interface TaskInfo {
	id: string;
	/** When it runs next; none for a task that is off or whose schedule is wrong. */
	next: string | null;
	/** What is wrong with its schedule. */
	problem: string | null;
	running: boolean;
}

export interface ScheduleInfo {
	/** Whether this process follows the schedules: another Vektora may be the one. */
	isLeader: boolean;
	tasks: TaskInfo[];
}

/** The tasks of the person: what is due, what runs and what ran. */
export interface ScheduleBridge {
	/** Forgets the runs that ended. */
	clear: () => Promise<void>;
	/**
	 * What to run in a terminal to go on with a run that ended, on the session it
	 * had; why it cannot be is thrown.
	 */
	continue: (runId: string) => Promise<AgentLaunch>;
	info: () => Promise<ScheduleInfo>;
	/** What a run said, as a person reads it. */
	log: (runId: string) => Promise<string>;
	/** Told when a run starts or ends. */
	onChanged: (handler: () => void) => Promise<() => void>;
	/** The next times of a schedule; what is wrong with it is thrown. */
	preview: (cron: string) => Promise<string[]>;
	/** Runs a task now. It spends tokens. */
	run: (taskId: string) => Promise<Run>;
	/** The runs, the newest first. */
	runs: () => Promise<Run[]>;
	/** Tells the core the language of the interface, for the tray and its notices. */
	setLanguage: (language: string) => Promise<void>;
	stop: (runId: string) => Promise<boolean>;
}

/** A tab carried out of its window, as the others and the core show it. */
export interface CarriedTab {
	label: string;
	color?: string;
	icon?: string;
	/** What letting it go does: over another window, and over none. */
	hints: { other: string; own: string };
	/** The colors it is drawn with out of the windows, as `0xRRGGBB`. */
	ink: {
		accent: number;
		background: number;
		foreground: number;
		line: number;
	};
}

/** A tab that is carried: the window it is over, and where on it. */
export interface TabHover {
	/** The pointer, from the corner of that window, in pixels of the screen. */
	x: number;
	y: number;
	tab: CarriedTab | null;
	target: null | string;
}

/** How the tabs opened in a folder look; what is empty is not said. */
export interface FolderLook {
	/** The avatar of the agents of its tabs: a figure, or `auto`. */
	avatar?: string;
	color: string;
	/** The name of an icon, or letters (`letters:Ap`). */
	icon: string;
	name: string;
	path: string;
}

export interface Config {
	agents: AgentsConfig;
	editor: EditorConfig;
	/** The ways to create an agent. */
	flows: Flow[];
	folderLooks: FolderLook[];
	git: GitConfig;
	harnessOverrides: Record<string, unknown>;
	harnessRoots: HarnessRoot[];
	history: HistoryConfig;
	http: HttpConfig;
	/** The shortcut of each action (`mod+shift+t`); empty for none. */
	keybindings: Record<string, string>;
	/** The harnesses that go first everywhere, by id, in their order. */
	pinnedHarnesses: string[];
	spelling: SpellingConfig;
	data: DataConfig;
	/** The lists of what can be written next, in the whole app. */
	suggest: SuggestConfig;
	providers: ProviderProfile[];
	/** The repository of the person's own scaffold, for the strategies that use one. */
	scaffoldPath: string;
	schedule: ScheduleConfig;
	/** The ids of the shells in the order the person gave them. */
	shellOrder: string[];
	shells: ShellProfile[];
	strategies: CreationStrategy[];
	tasks: Task[];
	terminal: TerminalConfig;
	window: WindowConfig;
}

export interface ConfigInfo {
	/** The settings as they come, before the person changes any. */
	defaults: Config;
	/** How the wheel moves things in this run. */
	smoothScroll: string;
	/** The material the windows of this run are made of: `none`, `mica`, `acrylic`. */
	backdrop: string;
	error: string | null;
	/** Whether nobody used the app here before this run. */
	isNew: boolean;
	/** The shortcuts the app ships, by action. */
	keybindings: Record<string, string>;
	path: string;
	platform: string;
	version: string;
}

/** What the app runs on. */
export interface SystemInfo {
	/** The system and its build. */
	system: string;
	/** The version of the web view that draws it. */
	webview: string;
}

/** Whether the tool of a provider is installed here. */
export interface ProviderStatus {
	id: string;
	installed: boolean;
	installHint: string;
	label: string;
	path: string;
	version: string;
}

export interface HarnessCommand {
	/** What it expects after its name, as its author wrote it. */
	argumentHint: string;
	description: string;
	/** Named by the harness as a way into it. */
	featured: boolean;
	/** What is typed after the slash. */
	name: string;
	provider: string;
}

/** A button in the bar of the agents of a harness: it writes a command or a text. */
export interface AgentShortcut {
	/** Whether the person is asked before it is sent. */
	asksFirst: boolean;
	/** The name of an icon; empty for the usual one. */
	icon: string;
	/** Whether it is left written, for the person to complete, and not sent. */
	isDraft: boolean;
	label: string;
	text: string;
}

/** A folder an agent works from. */
export interface Harness {
	id: string;
	/** The avatar of its agents, by name; empty for the one its id gives. */
	avatar: string;
	/** The colour of its card and of the tabs of its agents; empty for none. */
	color: string;
	commands: HarnessCommand[];
	description: string;
	icon: string;
	/** Whether it is the folder of the settings itself, and not one in it. */
	isRoot: boolean;
	/** Which of the two tells it: `icon` or `avatar`; the icon it has, when empty. */
	mark: string;
	name: string;
	/** The interface it shows beside its agents, when it names one. */
	panel: PanelSpec | null;
	path: string;
	shortcuts: AgentShortcut[];
	/** The folder of the settings it was found from, as written there. */
	root: string;
}

/** What a harness or an agent says of the panel to show beside its terminal. */
export interface PanelSpec {
	/** A page of the harness, from its root. */
	file: string;
	title: string;
	/** A server on this machine. */
	url: string;
}

/** A panel the interface can show. */
export interface Panel {
	/** A server, which a browser can open too; a page of the harness is not. */
	external: boolean;
	title: string;
	url: string;
}

/** What an agent asked to show beside it, or why it cannot be shown. */
export interface AgentPanel {
	id: string;
	error: string | null;
	panel: Panel | null;
}

/** What to run in a terminal for an agent to start. */
export interface AgentLaunch {
	id: string;
	args: string[];
	command: string;
	cwd: string;
	env: Record<string, string>;
	/** The panel its harness names, when it can be shown. */
	panel: Panel | null;
	/** Why the panel its harness names cannot be shown; empty when it can. */
	panelError: string;
	/** The mode it was asked to enter in; empty when that was left to its tool. */
	mode: string;
	/** Whether the tool tells what it is doing. */
	reportsState: boolean;
	title: string;
}

/** What an agent says it is doing. */
export type AgentActivity = 'idle' | 'waiting' | 'working';

/** An agent that another one started: a subagent. */
export interface AgentWorker {
	id: string;
	/** What it is called: `Explore`, or the name the person gave it. */
	kind: string;
	/** What it was started for or, when it ends, what it said. */
	text: string;
}

/**
 * What happened with the subagents of an agent. `busy`, one used a tool; `known`, what it
 * was started for; `left`, the ones that go on running as the agent ends its turn.
 */
export type AgentWorkerNews =
	| { event: 'busy' | 'ended' | 'known' | 'started'; worker: AgentWorker }
	| { event: 'left'; workers: AgentWorker[] };

/** Something an agent left running in the background. */
export interface AgentJobTold {
	id: string;
	/** `shell`, `subagent`, or what its tool calls it. */
	kind: string;
	/** What it is for, in words. */
	text: string;
	/** The command it runs, or what a subagent was asked. */
	command: string;
}

/**
 * What happened with what an agent has in the background. `left`, the ones that go on
 * running as it ends its turn.
 */
export type AgentJobNews =
	| { event: 'ended'; id: string }
	| { event: 'left'; jobs: AgentJobTold[] }
	| { event: 'started'; job: AgentJobTold };

/** What a job wrote so far. */
export interface AgentJobOutput {
	text: string;
	/** Whether there was more before it. */
	isCut: boolean;
	/** The file it is in. */
	path: string;
}

export interface AgentState {
	id: string;
	/** Nothing when only its subagents have news. */
	state?: AgentActivity;
	jobs?: AgentJobNews;
	workers?: AgentWorkerNews;
	/** What it is doing it with: the tool it is using, when the provider says. */
	detail?: string;
}

export interface AgentRequest {
	/** The account of Claude it runs with; the main one when none is named. */
	accountId?: string;
	/** The harness, or the path of any folder to work in. */
	harnessId: string;
	providerId: string;
	/** What the session starts from: a slash command of the harness, or words. */
	prompt?: string;
	/** Goes on with the last conversation of the folder. */
	resume?: boolean;
	/** The mode it enters in this once, whatever its harness is set to. */
	mode?: string;
	/** What a step of a flow asks of it. */
	step?: StepRequest;
}

/** A font installed on this machine. */
export interface FontFamily {
	/** Every character as wide as the next: what a terminal needs. */
	monospace: boolean;
	name: string;
}

/** What a tree of processes takes. */
export interface TreeUsage {
	bytes: number;
	/** The processor time its processes have taken so far, in milliseconds. */
	cpuMs: number;
	processes: number;
}

/** Something that went wrong with how the app is drawn. */
export interface Trouble {
	/** When, in milliseconds since 1970. */
	at: number;
	/** A process of the web view that ended, a screen the GPU gave up, a stop, or a failure of the core. */
	kind: 'context' | 'panic' | 'process' | 'stall';
	detail?: string;
	/** How long it stood still, in milliseconds. */
	ms?: number;
	/** The terminals that were on show. */
	shown?: number;
	tabs?: number;
}

/** What the app and each of its terminals take. */
export interface Performance {
	app: TreeUsage;
	/** How many processors there are. */
	cores: number;
	/** Each terminal, by the id the core gives it; or a notebook, by its pane. */
	sessions: Array<TreeUsage & { id: number; notebook?: string }>;
}

/** What runs the code of a project. */
export type RuntimeKind = 'bun' | 'deno' | 'node' | 'python';

/** A program a terminal would run its code with. */
export interface FoundRuntime {
	kind: RuntimeKind;
	path: string;
	/** Nothing when it did not say it. */
	version: string | null;
}

/** What a terminal runs the code of its folder with. */
export interface ShellRuntime {
	/** The Node the project asks for, and the file that says it. */
	asked: { file: string; text: string } | null;
	/** The Node its `package.json` admits. */
	engines: string | null;
	/** Whether it is what the shell started with, whatever it changed since. */
	isInitial: boolean;
	programs: FoundRuntime[];
}

/** A port a program of a terminal listens on. */
export interface OpenPort {
	/** The terminal, as the core names it. */
	id: number;
	port: number;
}

/** A commit message an agent wrote, and which agent. */
export interface WrittenMessage {
	id: string;
	text: string;
}

export interface SpawnOptions {
	/** The pane it is for: what lets its programs speak to the app. */
	paneId?: string;
	/** The account of Claude of its programs; the main one when none is named. */
	accountId?: string;
	args: string[];
	cols: number;
	command: string;
	rows: number;
	cwd?: string;
	env?: Record<string, string>;
}

export interface PtyExit {
	id: number;
	code: number | null;
}

/** The window of the app, as the title bar drives it. */
/** What waits for a window that opens: a tab of another, or its last session. */
export type WindowClaim =
	| { kind: 'session'; session: unknown }
	| { kind: 'tab'; tab: unknown }
	| null;

export interface WindowBridge {
	/** The name of this window among those of the app: `main`, or `vektora-N`. */
	label: string;
	/** The window of the app under the pointer; none over anything else. */
	at: () => Promise<string | null>;
	/** What waits for this window; given once. */
	claim: () => Promise<WindowClaim>;
	close: () => Promise<void>;
	/** Closes the window without asking it first. */
	destroy: () => Promise<void>;
	/** The windows that are open, the main one first. */
	list: () => Promise<string[]>;
	minimize: () => Promise<void>;
	/** Told when a window opens or closes. */
	onChanged: (handler: () => void) => Promise<() => void>;
	/**
	 * Told when the window is asked to close, by its button or by the system: it
	 * closes only once `destroy` is called.
	 */
	onCloseRequested: (handler: () => void) => Promise<() => void>;
	/**
	 * Told while something of the file manager of the system is held over the
	 * window, when it leaves, and when it is dropped, with what it was.
	 */
	onFileDrop: (handler: (drop: FileDrop) => void) => Promise<() => void>;
	/**
	 * Tells the window whether the app is light or dark: a window made of a
	 * material of the system wears it in that theme.
	 */
	setTheme: (theme: 'dark' | 'light') => Promise<void>;
	setZoom: (factor: number) => Promise<void>;
	show: () => Promise<void>;
	toggleMaximize: () => Promise<void>;
	/** Whether the window fills its screen. */
	isMaximized: () => Promise<boolean>;
}

/** Something in a folder. */
export interface FileEntry {
	hidden: boolean;
	kind: 'dir' | 'file';
	name: string;
	/** Its whole path, with `/` between its parts. */
	path: string;
	size: number;
	/** When it was last written, in milliseconds since 1970; 0 when it is not known. */
	modified?: number;
}

/** The text of a file, as a viewer takes it. */
export interface FileText {
	/** Whether the file is not text: it then has none here. */
	binary: boolean;
	size: number;
	text: string;
	/** Whether the file is longer than what is given of it. */
	truncated: boolean;
	/** Whether what is given of a longer one is its end: that of a log. */
	fromEnd?: boolean;
	/** What tells this version of the file from another: given back when it is saved. */
	stamp?: string;
	/**
	 * How its text was written when it is not UTF-8 (`utf-16`, `windows-1252`): it is
	 * shown, and not saved, which would write it as another file.
	 */
	encoding?: string;
}

/** A line of a file that has a text. */
export interface FileHit {
	/** From 1. */
	line: number;
	/** Its path from the folder that was searched. */
	path: string;
	/** The line, or the part of it around the text. */
	text: string;
}

/** A part of the lines that have a text. */
export interface FileHits {
	/** The last file that was looked into; none when there are no more after it. */
	after: string | null;
	hits: FileHit[];
}

/** The files of this machine: what the tree lists and the viewers read. */
export interface FilesBridge {
	create: (path: string, isDir: boolean) => Promise<void>;
	/** The folders git leaves out under one, whole; none outside a repository. */
	ignored: (dir: string) => Promise<string[]>;
	/** What is in a folder, one level of it. */
	list: (dir: string) => Promise<FileEntry[]>;
	/** What the project a folder is in says of its list of files, in `.vscode`. */
	vscode: (dir: string) => Promise<ProjectSettings | null>;
	/** The tasks the project a folder is in has, in `.vscode`; only read. */
	vscodeTasks: (dir: string) => Promise<ProjectTasks | null>;
	/** What changed under the folder that is followed. */
	onChanged: (handler: (change: FolderChange) => void) => Promise<() => void>;
	/** Opens a web or mail link in the browser of the person. */
	openExternal: (url: string) => Promise<void>;
	/** The folders of the person that are gone to often; none where it is not known. */
	places: () => Promise<{ desktop: string | null; home: string | null }>;
	read: (path: string) => Promise<FileText>;
	/** An image, as a URL that holds it. */
	readImage: (path: string) => Promise<string>;
	rename: (from: string, to: string) => Promise<void>;
	/** Shows a file in the file manager of the system; opens a folder there. */
	reveal: (path: string) => Promise<void>;
	/**
	 * What tells the version of a file on the disk, without reading it; empty for one
	 * that is not there.
	 */
	stamp: (path: string) => Promise<string>;
	/** The folder the tree of a folder starts at: its repository, or itself. */
	root: (dir: string) => Promise<string>;
	/**
	 * The lines that have a text, in the files under a folder. Another search stops the
	 * one before, which then gives nothing. They come by parts: `after` is where the part
	 * before stopped.
	 */
	search: (root: string, query: string, after?: string) => Promise<FileHits>;
	/** Sends a file or a folder to the recycle bin. */
	trash: (path: string) => Promise<void>;
	/** Every file under a folder, as paths from it. */
	walk: (root: string) => Promise<string[]>;
	/**
	 * Follows the files under a folder instead of the ones before, in a repository or
	 * not. Gives the folder whose changes will be told; with none, who asks looks every
	 * so often.
	 */
	watch: (dir: string | null) => Promise<string | null>;
	/**
	 * Writes a file, and gives what tells the version it left. With the `stamp` of the
	 * version that was read, a file that changed meanwhile is not written over: it fails
	 * with the code `files.changed_outside`.
	 */
	write: (path: string, text: string, stamp?: string) => Promise<string>;
	/**
	 * Copies a file or a folder to a new place, or moves it there. What is there goes to
	 * the recycle bin when it is to be replaced. Gives how many links were left out.
	 */
	put: (
		from: string,
		to: string,
		how: { moves: boolean; replaces: boolean },
	) => Promise<number>;
}

/**
 * Why a version of a file was kept: it was saved here, something else had changed it,
 * Claude was about to edit it, or its changes were about to be thrown away.
 */
export type VersionReason = 'beforeClaude' | 'beforeUndo' | 'found' | 'saved';

/** A version of a file that is kept on this computer. */
export interface FileVersion {
	id: string;
	/** When it was kept, in milliseconds since 1970. */
	at: number;
	bytes: number;
	reason: VersionReason;
}

/** A file that has versions. */
export interface KeptFile {
	/** Whether the file is still there. */
	exists: boolean;
	last: FileVersion;
	path: string;
	/** How many it has. */
	versions: number;
}

/** The versions of the files the app keeps by itself, apart from Git. */
export interface HistoryBridge {
	/** Forgets the versions of a file; of every one, when none is named. */
	clear: (path?: string) => Promise<void>;
	/** The files under a folder that have versions, the last changed first. */
	files: (dir: string) => Promise<KeptFile[]>;
	/** Puts a file back as it was in a version. How it is now is kept first. */
	restore: (path: string, id: string) => Promise<void>;
	/** The text of a version. */
	text: (path: string, id: string) => Promise<string>;
	/** The versions of a file, the last one first. */
	versions: (path: string) => Promise<FileVersion[]>;
}

/** Something the person asked an agent. */
export interface Prompt {
	/** The account of Claude that kept it; none for the main one. */
	accountId?: string;
	/** When it was, in milliseconds since 1970. */
	at: number;
	/** The folder of the session it was said in. */
	cwd: string;
	/** The session, as its tool names it. */
	session: string;
	text: string;
	/** Whether Claude said it, and not the person. */
	isReply?: boolean;
}

/** A prompt, with the agent, or the terminal, it was said to. */
export interface SaidPrompt extends Prompt {
	id: string;
}

/** What an agent answered, as it wrote it, when it has something to be copied from it. */
export interface AgentAnswer {
	/** The agent, or the terminal. */
	id: string;
	/** Its Markdown. */
	text: string;
	/** From before the conversation was taken up again: the person is not told of it. */
	isPast?: boolean;
}

/** What the person asked the agents, kept on this computer. */
export interface PromptsBridge {
	/** Told of each one as it is sent. */
	onSaid: (handler: (prompt: SaidPrompt) => void) => Promise<() => void>;
	/** Forgets some, by when they were; all of them, when none is named. */
	forget: (at: readonly number[]) => Promise<void>;
	/** The last first; with what Claude kept by itself, when it is wanted. */
	list: (withClaude: boolean) => Promise<Prompt[]>;
	/** What Claude said, the last first, from the logs it keeps: of a folder, or of all. */
	replies: (cwd?: string) => Promise<Prompt[]>;
}

/** An HTML file that is being served to a frame. */
export interface OpenPage {
	/** What the addresses of its folder start with. */
	base: string;
	/** What names it to the core. */
	key: string;
	/** The policy its frame holds everything it loads to, when one may use the network. */
	onlinePolicy: string;
	/** The policy its frame holds everything it loads to; none, with no core behind. */
	policy: string;
	/** The folder it is served from: its repository, or its own. */
	root: string;
	/** What the frame loads. */
	url: string;
}

/** The HTML files on show: served as they are, set apart from the app. */
export interface PagesBridge {
	/** Opens an HTML file in the browser of the person. */
	browse: (path: string) => Promise<void>;
	close: (key: string) => Promise<void>;
	open: (path: string) => Promise<OpenPage>;
	/** Serves a text in place of a file; the file again, with none. */
	setDraft: (key: string, path: string, text: string | null) => Promise<void>;
	/** Holds what its pages keep in the browser, for the next one of them. */
	setStore: (key: string, store: Record<string, string>) => Promise<void>;
	/** What tells the version of a file of it; nothing when it is not there. */
	stamp: (key: string, path: string) => Promise<string | null>;
	/**
	 * Lets a file bring things from other machines, or not any more. Gives what tells the
	 * version it was allowed for.
	 */
	setOnline: (
		key: string,
		path: string,
		isOnline: boolean,
	) => Promise<string | null>;
}

/** Git, in the repository a folder is in. */
export interface GitBridge {
	/** Something else of git: to bring, to join, to rename, to put back. */
	act: (dir: string, action: GitAction) => Promise<void>;
	/** Makes a folder for a new branch, beside the repository. Gives where it is. */
	addWorktree: (dir: string, name: string) => Promise<string>;
	/**
	 * The text of a file as its repository has it staged, to mark in the editor what
	 * changed since; empty for a new file, `null` for one with no changes to tell (in
	 * no repository, ignored, not a text).
	 */
	base: (path: string) => Promise<string | null>;
	/**
	 * Stages a text for a file, over the one its changes were told against. Tells
	 * whether it did: not when what is staged was another by then.
	 */
	stageBase: (path: string, base: string, text: string) => Promise<boolean>;
	/** Stops the fetch, pull or push that is running. */
	cancel: () => Promise<void>;
	/**
	 * Who wrote each line of a file, as it is on the disk, or as it was in a commit
	 * (`at`), where it may have had another name (`was`, inside of the repository).
	 */
	blame: (path: string, at?: string, was?: string) => Promise<FileBlame>;
	/**
	 * The text of a file in a commit (`HEAD`, a hash) or in the last one of a branch;
	 * `null` when it was not there.
	 */
	textAt: (path: string, at: string, was?: string) => Promise<string | null>;
	branches: (dir: string) => Promise<GitBranch[]>;
	commit: (dir: string, message: string) => Promise<string>;
	/** The files a commit changed. */
	commitFiles: (dir: string, hash: string) => Promise<ChangedFile[]>;
	/** All a commit says of itself, and how much it changed. */
	commitSummary: (dir: string, hash: string) => Promise<CommitSummary>;
	/** Has an AI tool write the message of what is staged. */
	commitMessage: (dir: string, providerId: string) => Promise<string>;
	/** What there is to settle in a file two sides changed. */
	conflict: (dir: string, path: string) => Promise<Conflict>;
	/** The lines each file gained and lost; `untracked` are those git does not know. */
	counts: (dir: string, untracked: string[]) => Promise<FileCounts[]>;
	createBranch: (dir: string, name: string) => Promise<void>;
	discard: (dir: string, paths: string[]) => Promise<void>;
	/** The last commits of the branch, past the ones skipped. */
	log: (dir: string, limit: number, skip?: number) => Promise<GitCommit[]>;
	/** The whole message of a commit; of the last one when none is named. */
	message: (dir: string, hash?: string) => Promise<string>;
	/** Tells that something changed in the repository that is followed. */
	onChanged: (handler: (change: FolderChange) => void) => Promise<() => void>;
	push: (dir: string) => Promise<void>;
	/** Takes one away; it fails when something in it is not in a commit. */
	removeWorktree: (dir: string, path: string) => Promise<void>;
	/** Stages files; none given, every change. */
	stage: (dir: string, paths: string[]) => Promise<void>;
	stash: (dir: string, message?: string) => Promise<void>;
	stashes: (dir: string) => Promise<GitStash[]>;
	/** The changes of the repository; nothing when the folder is in none. */
	status: (dir: string) => Promise<GitStatus | null>;
	switchBranch: (dir: string, name: string) => Promise<void>;
	unstage: (dir: string, paths: string[]) => Promise<void>;
	/**
	 * Follows the repository of a folder instead of the one before. Gives the root whose
	 * changes will be told; with none, who asks looks every so often.
	 */
	watch: (dir: string | null) => Promise<string | null>;
	/** The folders the repository is worked on in, the one that has it first. */
	worktrees: (dir: string) => Promise<Worktree[]>;
	/**
	 * Writes a file, or what is staged of it, with some of its changes taken or left.
	 * Gives what tells the new text; `null` when it was not what was shown any more, and
	 * nothing was written.
	 */
	writePart: (part: PartWrite) => Promise<string | null>;
	/** The commits that changed a file, also under the names it had. */
	fileLog: (
		dir: string,
		path: string,
		limit: number,
		skip?: number,
	) => Promise<FileCommit[]>;
	/** The commits of every branch, each with its parents. */
	graph: (
		dir: string,
		limit: number,
		skip?: number,
	) => Promise<GraphCommit[]>;
	/** Has an AI tool say how to settle a conflict: the lines it would leave. */
	mergeProposal: (
		dir: string,
		path: string,
		providerId: string,
		clash: Clash,
	) => Promise<string>;
	/** Settles a conflict; gives false when the file was changed meanwhile. */
	resolve: (
		dir: string,
		path: string,
		resolution: Resolution,
	) => Promise<boolean>;
	/** The commit of what is put aside, and its files. */
	stashFiles: (
		dir: string,
		index: number,
	) => Promise<[hash: string, files: ChangedFile[]]>;
	/** A file before and after a change. */
	versions: (
		dir: string,
		path: string,
		source: DiffSource,
		/** Where a renamed file was. */
		originalPath?: string,
	) => Promise<FileVersions>;
}

/** A conflict, as it is told to an AI tool. */
export interface Clash {
	/** The lines after it, as they are left. */
	after: string;
	/** What both sides started from; `null` when both added it. */
	base: string | null;
	/** The lines before it. */
	before: string;
	ours: string;
	oursName: string;
	theirs: string;
	theirsName: string;
}

/** Something changed in the repository a window follows. */
export interface FolderChange {
	/** Whether a file of the person changed, and not only what git keeps. */
	files: boolean;
	root: string;
}

/** A file with some of its changes taken or left, to be written. */
export interface PartWrite {
	dir: string;
	/** What told the text when it was shown; `null` when there was none. */
	expected: string | null;
	path: string;
	target: PartTarget;
	text: string;
}

/** What may be known of a secret. Its value is never part of it. */
export interface Secret {
	/** The hosts it may be sent to: a name, or `*.domain`. */
	allowedHosts: string[];
	/** Whether a command may be given it in its environment (`vektora run`). */
	allowRun: boolean;
	name: string;
	note: string;
}

/** A secret, as the interface sees it. */
export interface SecretInfo extends Secret {
	/** Whether a value is kept for it. */
	hasValue: boolean;
}

/**
 * The secrets of the person. A value goes in and never comes back: nothing here
 * gives one.
 */
export interface SecretsBridge {
	delete: (name: string) => Promise<void>;
	list: () => Promise<SecretInfo[]>;
	/** Keeps a secret; with no value given, the one it has stays. */
	save: (secret: Secret, value?: string) => Promise<void>;
}

/**
 * How long each stage of an answer took, in milliseconds, of the last place it was asked
 * to. A stage that did not happen, or was not measured, is not there.
 */
export interface HttpTimings {
	/** Reaching the host, through the proxy when there is one. */
	connectMs?: number;
	/** From the first of the answer to its end. */
	downloadMs?: number;
	/** What came before: redirections, and the answer that asked who is there. */
	earlierMs?: number;
	/** Looking up the name of the host. */
	lookupMs?: number;
	/** Writing the request. */
	sendMs?: number;
	tlsMs?: number;
	/** From the last of the request to the first of the answer. */
	waitMs?: number;
}

/** The answer to a request, with the secrets taken out. */
export interface HttpResponse {
	body: string;
	elapsedMs: number;
	/** How long it took until the answer began. */
	firstByteMs: number;
	headers: Array<[name: string, value: string]>;
	/** How many times a secret was taken out of the answer. */
	redacted: number;
	/** How many bytes its body has. */
	size: number;
	status: number;
	truncated: boolean;
	/** The names of the cookies of the jar it was asked with. */
	cookiesSent?: string[];
	/** The body of a picture, as base64. */
	image?: string;
	/** Whether the certificate of the site was not looked at: always to be in sight. */
	isInsecure?: boolean;
	/** Whether it is a stream of events: its body is empty, and they come apart. */
	isStream?: boolean;
	/** Where it was redirected to. */
	redirects?: string[];
	timings?: HttpTimings;
}

/** How a test of a script went. */
export interface HttpTest {
	error: string;
	name: string;
	passed: boolean;
}

/** How a request of a run went. */
export interface HttpStep {
	/** Why it did not reach its end. */
	error: string | null;
	/** The same, as a trouble the app has words for: its code, and what the core said. */
	problem?: { args?: Record<string, string>; code: string; detail: string };
	/** Its place in the file. */
	index: number;
	logs: string[];
	name: string;
	response: HttpResponse | null;
	/** Whether it was not sent: the answer it had was still good. */
	reused: boolean;
	/** The names it kept something under. */
	saved: string[];
	tests: HttpTest[];
	/** What was sent, with the secrets taken out. */
	sent: {
		headers: Array<[name: string, value: string]>;
		method: string;
		url: string;
	} | null;
	/** Whether a connection that stays open goes to a site whose certificate is not checked. */
	isInsecure?: boolean;
	/** The token the person has to log in for (`oauth.login`): it was not sent for that. */
	needsLogin?: string;
}

/** A request of a `.http` file to run. */
export interface HttpRun {
	/** The name this run is cancelled by. */
	id: string;
	/** Whether what it depends on is asked again, even with its answer still good. */
	fresh: boolean;
	index: number;
	/** The file it is of. */
	path: string;
	/** The text of the file as it is now. */
	text: string;
	/** Whether the person trusts what the file runs and sends: the core asks for it. */
	trusted: boolean;
	/** The tab it is of: what it leaves open is closed with it. */
	pane?: string;
}

/** What the runs of an environment left: it lasts until the app is closed. */
export interface HttpSession {
	/** The secrets they got: tokens. Never a value. */
	secrets: Secret[];
	variables: Record<string, string>;
}

/** Runs the requests of `.http` files: the core puts the secrets in and takes them out. */
export interface HttpBridge {
	cancel: (id: string) => Promise<void>;
	/** Forgets what the runs of an environment left. */
	forgetSession: (environment: string) => Promise<void>;
	session: (environment: string) => Promise<HttpSession>;
	/**
	 * The request and what it depends on, in the order they went. With `onLive`, an answer
	 * that is a stream of events (`isStream`) is followed: it is a connection called as the
	 * run, closed with `live.close`. Without it, it is read as any other.
	 */
	run: (
		run: HttpRun,
		onLive?: (events: LiveEvent[]) => void,
	) => Promise<HttpStep[]>;
}

/** What tells a cookie from the others of a jar. */
export interface CookieKey {
	domain: string;
	name: string;
	path: string;
}

/** A cookie of a jar. */
export interface Cookie extends CookieKey {
	/** Whether it goes to that host only, and not to the ones under it. */
	hostOnly: boolean;
	httpOnly: boolean;
	/** As the site said it; empty when it did not. Nothing is decided by it here. */
	sameSite: '' | 'Lax' | 'None' | 'Strict';
	/** Whether it goes only over TLS, or to this machine. */
	secure: boolean;
	/** Sensitive: it is for who edits it, and to be nowhere else. */
	value: string;
	/** When it ends, in seconds since 1970; with none it ends with the session. */
	expires?: number;
}

/**
 * The cookies the sites gave, one jar for each environment (empty for none). Each change
 * gives the ones there are after it.
 */
export interface CookiesBridge {
	/** Takes all of them away, or those of a domain. */
	clear: (environment: string, domain?: string) => Promise<Cookie[]>;
	list: (environment: string) => Promise<Cookie[]>;
	remove: (environment: string, cookie: CookieKey) => Promise<Cookie[]>;
	/** Writes one, in the place of another when it was one. */
	save: (
		environment: string,
		cookie: Cookie,
		before?: CookieKey,
	) => Promise<Cookie[]>;
}

/** How a token of OAuth 2 is, with nothing of it. */
export interface TokenInfo {
	name: string;
	/** What the server let it do, when it said so. */
	scope: string;
	/**
	 * `missing` and `ended` ask for somebody to log in; `renewable` ended, and is renewed
	 * when a request needs it.
	 */
	status: 'ended' | 'missing' | 'ready' | 'renewable';
	/** When it ends, in seconds since 1970, when it is known. */
	ends?: number;
	/** What is wrong with its settings. */
	problem?: string;
}

/** The code the person writes at the server, to log in with a device. */
export interface DeviceCode {
	environment: string;
	name: string;
	/** How long it is good for. */
	seconds: number;
	/** Where it is written. */
	url: string;
	userCode: string;
	/** The same with the code in it, when the server gives one. */
	completeUrl?: string;
}

/** The tokens of OAuth 2: they are only in the store of the system. */
export interface OauthBridge {
	/** Stops waiting for somebody to log in. */
	cancel: (environment: string, name: string) => Promise<void>;
	/** Forgets a token. The server is not told. */
	forget: (environment: string, name: string) => Promise<void>;
	list: (environment: string) => Promise<TokenInfo[]>;
	/**
	 * Gets a token with the person: it opens the browser, or tells a code (`onDevice`).
	 * It ends when there is one, and fails when nobody logs in within five minutes. A token
	 * of a client needs it too, once: from then on it is asked for by itself.
	 */
	login: (environment: string, name: string) => Promise<TokenInfo>;
	onDevice: (handler: (code: DeviceCode) => void) => Promise<() => void>;
}

/** A certificate, as the person is told of it. */
export interface CertificateInfo {
	/** When it is good until, in seconds since 1970. */
	ends: number;
	/** The SHA-256 of it. */
	fingerprint: string;
	/** Whether it is trusted: only told of an authority. */
	isAccepted: boolean;
	issuer: string;
	/** When it is good from, in seconds since 1970. */
	starts: number;
	subject: string;
}

/** Who is trusted on the way of the requests. A password goes in and never comes back. */
export interface NetworkBridge {
	/** Trusts authorities by their fingerprints, or no longer does. */
	accept: (fingerprints: string[], isAccepted: boolean) => Promise<void>;
	/** The certificates of a file of authorities. */
	authorities: (file: string) => Promise<CertificateInfo[]>;
	/** Whose a certificate is; it fails when it cannot be used, and says why. */
	certificate: (certificate: CertificateConfig) => Promise<CertificateInfo>;
	hasProxyPassword: (proxy: ProxyConfig) => Promise<boolean>;
	/** An empty one is forgotten. It is of the address and of the user of the proxy. */
	setProxyPassword: (proxy: ProxyConfig, password: string) => Promise<void>;
	/** An empty one is forgotten. It is of the site and of the file it is given with. */
	setPassphrase: (
		certificate: CertificateConfig,
		passphrase: string,
	) => Promise<void>;
}

/** A file of a collection to run. */
export interface CollectionFile {
	/** What it is called in what is told: its path from the folder of the collection. */
	name: string;
	path: string;
	/** The text of the file as it is now. */
	text: string;
	/** Whether the person trusts what the file runs and sends: the core asks for it. */
	trusted: boolean;
}

/** What tells a request of a run from the others: where it is, and when it went. */
export interface CollectionTurn {
	/** The name of its file. */
	file: string;
	index: number;
	/** The repetition, from one. */
	iteration: number;
	name: string;
	/** The row of data, from one; zero with no data. */
	row: number;
}

/** Many requests to run, one after the other. */
export interface CollectionRun {
	/** The name this run is cancelled by. */
	id: string;
	files: CollectionFile[];
	/** What it is called. */
	name: string;
	/** How long it waits between two requests; ten minutes at most. */
	pauseMs: number;
	/** How many times all of it is run. */
	repeat: number;
	/** The requests in the order they go, by the place of their file; none for all. */
	requests: Array<{ file: number; index: number }>;
	/** The folder of the collection: the only one a file of data is read from. */
	root: string;
	stopOnFailure: boolean;
	/**
	 * What fills the variables, a row at a time: a `.json` with a list of objects, or a
	 * CSV. With no text, `name` is its path from the folder of the collection.
	 */
	data?: { name: string; text?: string };
	/** Only these, of all that would be run: the ones that failed, to go again. */
	only?: CollectionTurn[];
	/** Whether each request is told with its answer whole (`steps`). */
	withAnswers?: boolean;
}

/** How a request of a run went. It has no body, no header and no value of a row. */
export interface CollectionResult extends CollectionTurn {
	/** The requests that were sent before it because it depends on them. */
	depends: string[];
	elapsedMs: number;
	/** Why it failed, when it was not a test. */
	error: string | null;
	/** The same, as a trouble the app has words for; a report of before has none. */
	problem?: { args?: Record<string, string>; code: string; detail: string };
	method: string;
	/** `skipped` is of what a run does not send: a socket, a call of gRPC. */
	outcome: 'failed' | 'passed' | 'skipped';
	size: number;
	status: number | null;
	tests: HttpTest[];
	/** Where it was sent, with the secrets taken out. */
	url: string;
}

/** How a run went: it may be kept as it is, for it has no secret. */
export interface CollectionReport {
	elapsedMs: number;
	/** Whether all of it was run, or it stopped at a failure. */
	end: 'cancelled' | 'done' | 'stopped';
	environment: string;
	failed: number;
	name: string;
	passed: number;
	results: CollectionResult[];
	skipped: number;
	startedAt: string;
	testsFailed: number;
	testsPassed: number;
	/** How many there were to run: more than the results when it ended early. */
	total: number;
	version: number;
}

/** What a run tells while it goes. The first request is at position zero. */
export type CollectionEvent =
	| {
			kind: 'finished';
			position: number;
			result: CollectionResult;
			/** What it depended on and itself the last, with their answers. */
			steps?: HttpStep[];
	  }
	| { kind: 'running'; position: number; turn: CollectionTurn }
	| { kind: 'started'; total: number };

/** What kind of try of a server it is: how many ask as the time goes. */
export type LoadKind = 'load' | 'smoke' | 'spike' | 'stress';

/** The requests of a run, asked again and again by several at once, for some time. */
export interface LoadRun extends CollectionRun {
	kind: LoadKind;
	/** How long they take to all be there, in a try of load. */
	rampSeconds: number;
	/** How long it lasts: ten minutes at most. */
	seconds: number;
	/** The most that ask at once: a hundred at most. */
	users: number;
}

/** How a second of a try went. */
export interface LoadSecond {
	/** How many answers came in it, failed ones too. */
	done: number;
	failed: number;
	medianMs: number;
	p95Ms: number;
	/** Which second it is, from zero. */
	second: number;
	/** How many were asking. */
	users: number;
}

/** How a try went: numbers only, with no address and no words of an error. */
export interface LoadReport {
	done: number;
	elapsedMs: number;
	/** `limit` is the most requests a try sends. */
	end: 'cancelled' | 'done' | 'limit';
	failed: number;
	kind: LoadKind;
	maxMs: number;
	meanMs: number;
	medianMs: number;
	minMs: number;
	p90Ms: number;
	p95Ms: number;
	p99Ms: number;
	/** How many answers came each second, over the whole try. */
	perSecond: number;
	/** How many failed for each reason: the code of a trouble, `tests` or `status`. */
	problems: Record<string, number>;
	/** How long it was to last. */
	seconds: number;
	secondsTold: LoadSecond[];
	/** How many came with each status; `none` is no answer at all. */
	statuses: Record<string, number>;
	users: number;
}

/** What a try tells while it goes. */
export type LoadEvent =
	| { done: number; failed: number; kind: 'tick'; second: LoadSecond }
	| { kind: 'started' };

/** Runs many requests of `.http` files, and says how they went. */
export interface CollectionsBridge {
	/** Stops a run: it gives what it had until then. */
	cancel: (id: string) => Promise<void>;
	/** Tries how a server holds. It is stopped as a run is. */
	load: (
		run: LoadRun,
		onEvent: (event: LoadEvent) => void,
	) => Promise<LoadReport>;
	/** Fails when nothing could be run: a file that is not trusted, data that is broken. */
	run: (
		run: CollectionRun,
		onEvent: (event: CollectionEvent) => void,
	) => Promise<CollectionReport>;
	/** The text of a file that says how a run went. */
	write: (
		report: CollectionReport,
		format: 'json' | 'junit',
	) => Promise<string>;
}

/** Names and what they are, in the order they came: headers, trailers, properties. */
export type LiveDetails = Array<[name: string, value: string]>;

/** A message of a connection, with the secrets taken out. */
export interface LiveMessage {
	/** When it came or went, in milliseconds since 1970. */
	at: number;
	details: LiveDetails;
	/** Whether it was longer than what is given of it. */
	isCut: boolean;
	/** `binary` has its text as base64; `control` is what the protocol says of itself. */
	kind: 'binary' | 'control' | 'text';
	/** What it goes by: a topic, the name of an event. Empty for none. */
	label: string;
	/** Its place among all of the connection, from one: also of the ones lost. */
	number: number;
	/** How many times a secret was taken out of it. */
	redacted: number;
	/** How many bytes it had. */
	size: number;
	text: string;
	way: 'in' | 'out';
}

/** How a connection ended. */
export interface LiveEnd {
	by: 'error' | 'server' | 'timeout' | 'you';
	/** What the protocol calls it: `OK`, `NOT_FOUND`, `1000`. Empty when it says none. */
	code: string;
	details: LiveDetails;
	text: string;
}

/** Something a connection tells. `closed` is the last, and comes always. */
export type LiveEvent =
	| { bytes: number; messages: number; type: 'dropped' }
	| { details: LiveDetails; type: 'open'; url: string }
	| (LiveEnd & { type: 'closed' })
	| (LiveMessage & { type: 'message' });

/** A message to send, as it is written: with the names of variables and secrets in it. */
export interface LiveOutgoing {
	/** `send` when it is not said; `end` says that nothing more is sent. */
	act?: 'end' | 'send' | 'subscribe' | 'unsubscribe';
	/** Socket.IO: the name of the event; its text is then the arguments. */
	event?: string;
	/** Whether its text is base64, of bytes sent as they are. WebSocket and MQTT. */
	isBinary?: boolean;
	/** MQTT: how sure it is that it arrives. */
	qos?: number;
	/** Socket.IO: the event this one confirms, by the `ack` of its details. */
	replyTo?: number | null;
	/** MQTT: whether the server keeps it for who subscribes later. */
	retain?: boolean;
	text?: string;
	/** MQTT: where it is published, or what is subscribed to. */
	topic?: string;
	/** Socket.IO: whether the other side is asked to confirm it. */
	wantsAck?: boolean;
}

/** How a request that stays open was opened. */
export interface LiveOpened {
	/** Whether it is open. When it is not, the last step says why. */
	isOpen: boolean;
	/** How what it depends on went, and itself the last. */
	steps: HttpStep[];
}

export interface GrpcMethod {
	/** The messages it takes and gives, by their full names. */
	input: string;
	isClientStreaming: boolean;
	isServerStreaming: boolean;
	name: string;
	output: string;
	/** What is written after the host: `package.Service/Method`. */
	path: string;
	/** A message it may be called with, as JSON. */
	sample: string;
}

/** A service that may be called. */
export interface GrpcService {
	methods: GrpcMethod[];
	name: string;
}

/**
 * The connections of the `.http` files that stay open: gRPC, WebSocket, SSE, Socket.IO
 * and MQTT. Each is of its window and of its tab, and is called by the id of its run.
 */
export interface LiveBridge {
	/** Closes a connection, or stops opening it. */
	close: (id: string) => Promise<void>;
	/** Waits until it is written; it fails with why it could not be. */
	send: (id: string, message: LiveOutgoing) => Promise<void>;
	/**
	 * What a gRPC request may call: from its `.proto` files, or from the server. Its
	 * address may be only the host.
	 */
	services: (run: HttpRun) => Promise<GrpcService[]>;
	/** Waits until it is open. What it says comes to `onEvent`, several at a time. */
	open: (
		run: HttpRun,
		onEvent: (events: LiveEvent[]) => void,
	) => Promise<LiveOpened>;
}

/** What runs the cells of a notebook. */
export type KernelRuntime = 'node' | 'python';

/** A cell to run, in the program of its notebook: it is started when it is not there. */
export interface CellRun {
	/** The notebook: its pane. */
	id: string;
	code: string;
	/** The folder it runs in: the one of the notebook. */
	folder: string;
	/** What the cell is called where it fails. */
	name: string;
	runtime: KernelRuntime;
	typescript?: boolean;
}

/** Something a cell gives while it runs. */
export type KernelOutput =
	| {
			ename: string;
			evalue: string;
			traceback: string[];
			type: 'error';
	  }
	| { data: Record<string, unknown>; type: 'display' | 'result' }
	| { name: 'stderr' | 'stdout'; text: string; type: 'stream' }
	| { type: 'clear'; wait: boolean };

/** Why a cell did not run, or did not end. */
export type KernelFault =
	| { detail: KernelRuntime; kind: 'missing' }
	| { detail: string; kind: 'ended' | 'old' | 'start' }
	| { kind: 'busy'; detail?: undefined };

/** Runs the cells of the notebooks, in the Python and the Node of this machine. */
export interface KernelsBridge {
	/** Ends the programs of a notebook, with all its cells left in them. */
	end: (id: string) => Promise<void>;
	/** The program that would run the cells of a folder. Nothing is run to know it. */
	find: (runtime: KernelRuntime, folder: string) => Promise<string | null>;
	/** Asks the cell that runs to stop: what the cells left stays. */
	stop: (id: string) => Promise<void>;
	/** Runs a cell and waits for it to end; it fails with a `KernelFault`. */
	run: (
		run: CellRun,
		onOutput: (given: KernelOutput[]) => void,
	) => Promise<{ isCut: boolean; ok: boolean }>;
}

/** Whose a setting of Claude is, from the one that wins to the one that yields. */
export type ClaudeScope = 'local' | 'managed' | 'project' | 'user';

/** Whether a server is started with an agent. */
export type ServerState = 'hidden' | 'off' | 'on' | 'pending' | 'rejected';

/** An MCP server of Claude, with nothing in it that may be a secret. */
export interface ClaudeServer {
	file: string;
	/** The names of the variables or the headers it is given. */
	given: string[];
	kind: string;
	name: string;
	scope: ClaudeScope;
	state: ServerState;
	/** The command it is started with, or its address. */
	target: string;
}

export type RuleKind = 'allow' | 'ask' | 'deny';

export interface ClaudeRule {
	file: string;
	kind: RuleKind;
	rule: string;
	scope: ClaudeScope;
}

/** Something a file of settings of Claude says. */
export interface ClaudeSaid {
	file: string;
	scope: ClaudeScope;
	value: string;
}

/** A program Claude runs by itself when something happens. */
export interface ClaudeHook {
	command: string;
	event: string;
	file: string;
	matcher: string;
	scope: ClaudeScope;
}

/** All Claude is set to in a folder, or everywhere when none is named. */
export interface ClaudeView {
	/** The folders it may use besides its own. */
	folders: ClaudeSaid[];
	/** Whether only the servers of the organisation are used. */
	hasManagedServers: boolean;
	hooks: ClaudeHook[];
	/** Whether only the rules of the organisation count. */
	isLocked: boolean;
	/** Whether the person told Claude to trust the folder. */
	isTrusted: boolean;
	/** The mode it starts in, the one that wins first. */
	modes: ClaudeSaid[];
	rules: ClaudeRule[];
	/** The program that gives a server its secrets. */
	runner: string;
	servers: ClaudeServer[];
	/** The files that are there, and why one could not be read. */
	sources: Array<{ path: string; problem: string; scope: ClaudeScope }>;
}

/** A change to the servers of Claude, made by `claude mcp`. */
export type ServerChange =
	| {
			name: string;
			scope: ClaudeScope;
			server: Record<string, unknown>;
			type: 'add';
	  }
	| { name: string; scope: ClaudeScope; type: 'remove' }
	| { name: string; type: 'logout' };

/** What Claude Code is set to. Its files are only read; a change is asked of it. */
/** Whether a tool of the person may be used. */
export type ToolTrust = 'approved' | 'broken' | 'changed' | 'new';

/** A tool the person wrote for their agents: a file of JavaScript. */
export interface OwnTool {
	code: string;
	/** Why it is not a tool; empty when it is. */
	error: string;
	/** The name of its file. */
	file: string;
	/** What tells this code from any other. */
	hash: string;
	path: string;
	/** About how much it takes from the context of each agent that has it. */
	tokens: number;
	trust: ToolTrust;
	/** What its file says of it. */
	declared: {
		description: string;
		name: string;
		permissions: { files: boolean; hosts: string[]; secrets: string[] };
		/** What it takes, as JSON Schema writes each; `optional` for what it may not. */
		input: Record<
			string,
			{ type: string; description?: string; optional?: boolean }
		>;
	};
}

/** How a call of a tool went. */
export interface ToolCall {
	elapsedMs: number;
	error: string | null;
	logs: string[];
	output: string;
}

/** The tools of the person. */
export interface ToolsBridge {
	/** Makes the file of a new one, and gives its path. */
	create: (name: string) => Promise<string>;
	list: () => Promise<OwnTool[]>;
	/** Uses one, in the folder of a harness: only one they said yes to. */
	call: (
		file: string,
		input: Record<string, unknown>,
		folder: string,
	) => Promise<ToolCall>;
}

/** The settings of Claude the app changes, as its own file says them. */
export interface ClaudeOptions {
	path: string;
	/** Why the file could not be read; empty when it was. */
	problem: string;
	/** What the file said: it is only written while it still says it. */
	stamp: string;
	/** The value of each key that is there, by its place (`permissions.defaultMode`). */
	values: Record<string, unknown>;
}

export interface ClaudeBridge {
	/** Changes its servers; it gives what Claude said. */
	change: (
		folder: string | null,
		change: ServerChange,
		accountId?: string,
	) => Promise<string>;
	/** Who is signed in to an account. */
	account: (accountId: string) => Promise<AccountStatus>;
	/** The commands and skills it takes after a slash in a folder. */
	commands: (folder: string, accountId?: string) => Promise<HarnessCommand[]>;
	/** The settings of its own that can be changed from here. */
	options: (accountId?: string) => Promise<ClaudeOptions>;
	/** Whether Claude has the plugin of the app. */
	plugin: (accountId?: string) => Promise<ClaudePlugin>;
	/** Installs the plugin of the app in Claude, or takes it away. */
	pluginChange: (
		install: boolean,
		accountId?: string,
	) => Promise<ClaudePlugin>;
	/** Takes the colours the app wears now as the theme of its agents. */
	wearTheme: (theme: ClaudeTheme) => Promise<void>;
	/** Changes those settings, all or none; a key with `null` is taken away. */
	setOptions: (
		changes: Readonly<Record<string, unknown>>,
		seen: string,
		accountId?: string,
	) => Promise<ClaudeOptions>;
	/** What it says of the limits of the person, in its words. No model is asked. */
	usage: (accountId?: string) => Promise<string>;
	view: (folder: string | null, accountId?: string) => Promise<ClaudeView>;
	/** Tests a server, which starts it. */
	test: (
		folder: string | null,
		name: string,
		accountId?: string,
	) => Promise<{ isOk: boolean; status: string }>;
}

/** The fonts another editor of the person is set to. */
export interface EditorFonts {
	fontFamily: string;
	fontLigatures: boolean;
	fontSize: number | null;
}

/** A profile of VS Code, with what it says that has a place here. */
export interface EditorProfile {
	/** Its folder; empty for the default one. */
	id: string;
	/** Empty for the default one. */
	name: string;
	/** How many settings it says that have no place here. */
	others: number;
	/** By the names VS Code gives them. */
	values: Record<string, boolean | number | string>;
}

/** Something of the file manager of the system over the window. */
export type FileDrop =
	| { type: 'leave' }
	| (DropPoint & { paths: string[]; type: 'drop' })
	| (DropPoint & { type: 'over'; count?: number });

/** Where the pointer is in the page; nothing where it is not told. */
export interface DropPoint {
	x?: number;
	y?: number;
}

/** Something the app is asked to do from outside the window. */
export type AppRequest =
	| { harnessId: string; kind: 'agent' }
	| { kind: 'file'; path: string }
	| { kind: 'folder'; path: string }
	| { kind: 'runs' }
	| { kind: 'terminal' };

/** Everything the interface may ask of the core. */
/** What a database speaks. */
export type DbEngine =
	| 'iris'
	| 'mongodb'
	| 'mysql'
	| 'jdbc'
	| 'odbc'
	| 'postgres'
	| 'redis'
	| 'sqlite'
	| 'sqlserver';

/** How the way to a server is protected. */
export type DbTls = 'insecure' | 'off' | 'verify';

/** A connection to a database, as it is kept. Its password goes apart, and never comes. */
export interface DbConnection {
	database: string;
	engine: DbEngine;
	/** The file of SQLite. */
	file: string;
	host: string;
	id: string;
	name: string;
	/** The data source, or the connection string, of ODBC. */
	odbc: string;
	/** `native` or `jdbc`, for the engines with both; empty for what the settings say. */
	driver: string;
	/** The driver of an engine that only goes by JDBC, and its address. */
	jdbcDriver: string;
	jdbcUrl: string;
	/** Its version, or the path of a jar; empty for the one of the settings. */
	jdbcFrom: string;
	/** What its driver is told besides, as `name=value` in a line each. */
	jdbcProperties: string;
	/** What only some engines know, by name. */
	options: Record<string, string>;
	/** 0 for the usual one. */
	port: number;
	/** Whether others depend on what it holds: each thing that writes is asked about. */
	production: boolean;
	readOnly: boolean;
	tls: DbTls;
	urlPrefix: string;
	user: string;
	/** The files of who signs the certificate of the server, and of the one of this side. */
	caFile: string;
	clientCert: string;
	clientKey: string;
	/** The name its certificate has, when it is not the one of the host. */
	tlsName: string;
	/** The machine of `ssh` the way goes by; empty to go straight. */
	sshHost: string;
	/** The port of this machine the tunnel takes; 0 for any. */
	sshPort: number;
	/** What is run as soon as it is open. */
	initSql: string;
	/** 0 for what the settings say, as the ones that follow. */
	connectSeconds: number;
	idleMinutes: number;
	/** Less than 0 for as long as a statement needs. */
	statementSeconds: number;
	/** The colour of its mark and the folder it is in; empty for none. */
	color: string;
	folder: string;
}

/** The steps to be in a server, in their order. */
export type DbStage = 'credentials' | 'database' | 'encryption' | 'server';

/** Why a connection was not opened. */
export type DbCause =
	| 'certificate'
	| 'database'
	| 'driver'
	| 'host'
	| 'login'
	| 'permission'
	| 'port'
	| 'timeout'
	| 'tunnel';

/** How databases are connected to. */
/** A rule of a filter of objects. One that is off, or says nothing, does not count. */
export interface ObjectRule {
	by: 'contains' | 'ends' | 'oneOf' | 'regex' | 'starts' | 'wildcard';
	/** Leaves in what is so, or takes it out. */
	isIncluded: boolean;
	isOn: boolean;
	/** What is looked at; `all` is the schema with the name. */
	of: 'all' | 'kind' | 'name' | 'schema';
	text: string;
}

/** Which objects of a database are seen: the ones it includes, but for what it excludes. */
export interface ObjectFilter {
	id: string;
	name: string;
	rules: ObjectRule[];
}

/** How a table is read to be taken to a file. */
export type ExportStrategy = 'key' | 'offset' | 'range' | 'stream';

/** What kind of file a table is taken to. */
export type ExportFormat = 'csv' | 'json' | 'jsonLines' | 'tsv';

/** A column of the file. */
export interface ExportColumn {
	/** How its values are written: a date only with its day, or with it first. */
	format: 'auto' | 'day' | 'dayFirst' | 'text';
	/** The value of one that comes from no column. */
	fixed: string;
	/** The column it comes from; none for a value that is always the same. */
	from: string | null;
	/** How it is called in the file. In JSON, a point in it makes an object. */
	name: string;
}

/** How the file is written. */
export interface ExportWriting {
	format: ExportFormat;
	hasHeader: boolean;
	/** Whether it says that it is UTF-8 with its first bytes, as Excel wants it. */
	hasMark: boolean;
	/** Compressed with gzip. */
	isPacked: boolean;
	/** What a value that is not there is, in a CSV. */
	nullText: string;
	/** How many rows each file has; one file with all of them for a zero. */
	partRows: number;
	quotesAll: boolean;
	separator: string;
	/** Whether a value that is not there is left out of its object, in JSON. */
	skipsNull: boolean;
}

/** What is taken to a file, and how. */
export interface ExportSpec {
	/** The columns of the file; all as they come, for none. */
	columns: ExportColumn[];
	connection: string;
	database: string | null;
	/** About how many rows there are, when it is known. */
	estimate: number | null;
	file: string;
	/** The key, or the columns that give the order: no two rows may have the same. */
	keys: string[];
	/** The most rows; all of them for a zero. */
	mostRows: number;
	/** What the server takes well, for a zero. */
	pageRows: number;
	pageSeconds: number;
	/** How many read at once, when it is read in stretches. */
	readers: number;
	/** Whether it may take the place of a file that is there. */
	replaces: boolean;
	/** How long the server is left to rest between two pages. */
	restMs: number;
	retries: number;
	source:
		| { condition: string; path: DbStep[]; type: 'table' }
		| { text: string; type: 'query' };
	strategy: ExportStrategy;
	writing: ExportWriting;
}

/** A table that is being taken to a file, or that was. */
export interface ExportJob {
	/** Which try it is waiting for; 0 when nothing went wrong. */
	attempt: number;
	bytes: number;
	/** Whether it goes on from where it is, or only from the beginning. */
	canResume: boolean;
	created: number;
	elapsed: number;
	error: Pick<DbError, 'code' | 'kind' | 'message'> | null;
	files: string[];
	id: string;
	pageRows: number;
	rows: number;
	spec: ExportSpec;
	/** The rows a second, of late. */
	speed: number;
	state: 'done' | 'failed' | 'paused' | 'running' | 'waiting';
}

/** What a table can be read by. */
export interface ExportPlan {
	columns: DbColumnInfo[];
	engine: DbEngine;
	/** Whether its key can be cut in stretches, to read many at once. */
	hasStretches: boolean;
	keys: string[];
	strategy: ExportStrategy;
}

/** The columns of a file and how it is written, to be used again. */
export interface ExportPreset {
	columns: ExportColumn[];
	name: string;
	writing: ExportWriting;
}

/** How a table is taken to a file when nothing else is said. */
export interface ExportConfig {
	/** How many go at the same time; the others wait. */
	atOnce: number;
	/** Where the files are left; the downloads of the person, when it is empty. */
	folder: string;
	format: ExportFormat;
	pageRows: number;
	pageSeconds: number;
	presets: ExportPreset[];
	retries: number;
	/** `auto`, or one of the strategies. */
	strategy: string;
}

/** The tables that are taken to a file while the person does something else. */
export interface ExportsBridge {
	/** Where the files are left, when nothing else is said. */
	folder: () => Promise<string>;
	list: () => Promise<ExportJob[]>;
	/** Told how far one is, and how it ended. */
	onChanged: (handler: (job: ExportJob) => void) => Promise<() => void>;
	/** Told that one was taken out of the list, by its id. */
	onGone: (handler: (id: string) => void) => Promise<() => void>;
	pause: (id: string) => Promise<void>;
	/** Asks the person for a file to write; none when they leave it. */
	pick: (file: string) => Promise<string | null>;
	plan: (id: string, path: readonly DbStep[]) => Promise<ExportPlan>;
	/** How the first rows would be in the file. */
	preview: (spec: ExportSpec) => Promise<string>;
	/** Takes one out of the list, with what it did not end of writing. */
	remove: (id: string) => Promise<void>;
	/** Goes on from where it was left, or from the beginning. */
	resume: (id: string, again: boolean) => Promise<void>;
	start: (spec: ExportSpec) => Promise<ExportJob>;
}

/** What is said of a JDBC driver. What is empty is what is usual. */
export interface JdbcDriver {
	/** What it is called in a repository, as `group:name`. */
	artifact: string;
	class: string;
	/** A jar of this machine, in the place of the ones that are downloaded. */
	jar: string;
	/** The name of one the person added. */
	name: string;
	version: string;
}

/** A repository of Maven. Its password is in the store of the system. */
export interface JdbcSource {
	id: string;
	isOn: boolean;
	name: string;
	url: string;
	user: string;
}

/** The drivers of JDBC: another way to a database than the native one. */
export interface JdbcConfig {
	drivers: Record<string, JdbcDriver>;
	/** The engines that go by it when their connection says nothing. */
	engines: string[];
	/** Empty for the one that is found. */
	java: string;
	memoryMegabytes: number;
	/** In the order they are asked. */
	sources: JdbcSource[];
}

/** A driver, with what there is of it on this machine. */
export interface JdbcDriverInfo {
	/** How its address begins; empty for the engines that have a form, and for one's own. */
	address: string;
	artifact: string;
	/** The versions that are here, the newest first. */
	here: string[];
	id: string;
	/** Whether its jar is one of the person. */
	isOwn: boolean;
	jar: string;
	name: string;
	/** `unknown` is here, and nobody said that it may run. */
	standing: 'missing' | 'ready' | 'unknown';
	version: string;
}

export interface JdbcState {
	drivers: JdbcDriverInfo[];
	java: { isOwn: boolean; path: string; version: string } | null;
	/** The sources that have a password. */
	withPassword: string[];
}

/** How much of a file came, in bytes; a total of 0 is one that is not known. */
export interface JdbcStep {
	done: number;
	total: number;
}

/** What is told by all of these goes by the settings that are given, applied or not. */
export interface JdbcBridge {
	/** Brings a version of a driver, that is checked before it is kept. */
	download: (
		config: JdbcConfig,
		id: string,
		version: string,
		onStep: (step: JdbcStep) => void,
	) => Promise<JdbcState>;
	/** Brings a Java only for this app. */
	java: (
		config: JdbcConfig,
		onStep: (step: JdbcStep) => void,
	) => Promise<JdbcState>;
	/** Keeps the password of a source; an empty one is forgotten. */
	sourcePassword: (source: JdbcSource, password: string) => Promise<void>;
	state: (config: JdbcConfig) => Promise<JdbcState>;
	/** Lets a jar run, as it is now. */
	trust: (config: JdbcConfig, jar: string) => Promise<JdbcState>;
	/** The versions its sources have, the newest first. */
	versions: (config: JdbcConfig, id: string) => Promise<string[]>;
}

export interface DataConfig {
	jdbc: JdbcConfig;
	/** How a table is taken to a file when nothing else is said. */
	export: ExportConfig;
	/** How much of a long value is brought to the results, in kilobytes. */
	cellKilobytes: number;
	/** How a date is read in the results: `iso` or `dayFirst`. */
	dates: string;
	/** How the absence of a value is read in the results. */
	nullText: string;
	/** How many rows of a table are asked for at a time. */
	pageRows: number;
	/** The filter a new connection begins with; empty for none. */
	defaultFilter: string;
	/** The filter of each connection, or of a branch of it, by the branch; empty for none. */
	filterOf: Record<string, string>;
	filters: ObjectFilter[];
	/** Puts apart the tables, the views and the routines of a schema. */
	groupByKind: boolean;
	/** Leaves out of the tree what a server has for itself. */
	hideSystem: boolean;
	confirmProduction: boolean;
	connectSeconds: number;
	idleMinutes: number;
	readOnly: boolean;
	reconnect: boolean;
	/** 0 for as long as it needs. */
	statementSeconds: number;
}

export interface DbConnectionInfo extends DbConnection {
	hasPassword: boolean;
}

export interface DbServerInfo {
	connectMs: number;
	latencyMs: number;
	server: string;
}

export type DbNodeKind =
	| 'collection'
	| 'column'
	| 'database'
	| 'index'
	| 'key'
	| 'prefix'
	| 'routine'
	| 'schema'
	| 'table'
	| 'view';

/** A step from the root of the tree of a connection to a branch. */
export interface DbStep {
	kind: DbNodeKind;
	name: string;
}

export interface DbColumnInfo {
	name: string;
	nullable: boolean;
	primaryKey: boolean;
	type: string;
	default?: string;
	/** The column it is of, as `schema.table.column`. */
	foreignKey?: string;
}

export interface DbNode extends DbStep {
	hasChildren: boolean;
	column?: DbColumnInfo;
	detail?: string;
}

export interface DbTableColumns {
	columns: DbColumnInfo[];
	schema: string;
	table: string;
}

/** What a statement may do, from the least to the worst. */
export type DbRisk = 'destroys' | 'read' | 'write' | 'writeWithoutCondition';

/** What went wrong. The core rejects with one of these. */
export interface DbError {
	kind:
		| 'busy'
		| 'cancelled'
		| 'connect'
		| 'lost'
		| 'refused'
		| 'server'
		| 'settings'
		| 'timedOut'
		| 'unsupported';
	message: string;
	/** Why it was not opened, and the step it stopped at, when they are known. */
	cause?: DbCause;
	stage?: DbStage;
	code?: string;
	hint?: string;
	/** Its place in the script, from 1. */
	position?: { column: number; line: number };
}

/** A value: what it is in JSON, but for a text that was cut and for something binary. */
export type DbCell =
	| boolean
	| number
	| string
	| { hex: string; size: number }
	| { size: number; text: string }
	| null;

export interface DbColumn {
	kind: 'binary' | 'bool' | 'date' | 'json' | 'null' | 'number' | 'text';
	name: string;
	type: string;
}

/** What a run tells while it goes on. */
export type DbEvent = { statement: number } & (
	| { columns: DbColumn[]; result: number; type: 'columns' }
	| { elapsedMs: number; affected?: number; type: 'done' }
	| { elapsedMs: number; error: DbError; type: 'failed' }
	| { line: number; risk: DbRisk; text: string; type: 'started' }
	| {
			result: number;
			rows: number;
			truncated?: 'bytes' | 'rows';
			type: 'resultEnd';
	  }
	| { result: number; rows: DbCell[][]; type: 'rows' }
	| { text: string; type: 'notice' }
);

export interface DbRunOptions {
	/** The worst the person said yes to. */
	allowed: DbRisk;
	limits: { maxBytes: number; maxCell: number; maxRows: number };
	timeoutMs: number;
}

/** A statement of a script; its place counts as a page does. */
export interface DbStatement {
	at: { column: number; line: number };
	end: number;
	risk: DbRisk;
	start: number;
	text: string;
}

/** A column with a value: what it has, or what it is to have. */
export interface DbField {
	column: string;
	kind: DbColumn['kind'];
	value: DbCell;
}

/** What is done to a row of a table. */
export type DbRowChange =
	| {
			after: DbField[];
			/** What the person saw in what is changed: nothing is written over another. */
			before: DbField[];
			key: DbField[];
			type: 'update';
	  }
	| { before: DbField[]; key: DbField[]; type: 'delete' }
	| { type: 'insert'; values: DbField[] };

/** The changes to the rows of a table. */
export interface DbEdit {
	changes: DbRowChange[];
	path: DbStep[];
}

/** All of the changes were kept, or none; `at` is the one that could not be made. */
export type DbEditOutcome =
	| { error: DbError; type: 'failed'; at?: number }
	| { rows: number; type: 'saved' };

export interface OdbcSources {
	dataSources: Array<{ driver: string; name: string }>;
	drivers: string[];
}

/** The expressions run by the ICU of the system. */
export interface RegexBridge {
	run: (ask: RegexAsk) => Promise<RegexAnswer>;
	/** Its version; nothing where there is none. */
	version: () => Promise<string | null>;
}

/** Where a page is in its window, in the pixels of the screen. */
export interface BrowserPlace {
	height: number;
	width: number;
	x: number;
	y: number;
}

/** What a page is at. */
export interface BrowserState {
	canGoBack: boolean;
	canGoForward: boolean;
	/** Why it is not there. */
	error:
		| 'certificate'
		| 'ended'
		| 'not_found'
		| 'offline'
		| 'other'
		| 'refused'
		| null;
	/** Its icon, as a `data:` address; empty without one. */
	icon: string;
	id: string;
	isLoading: boolean;
	title: string;
	url: string;
	zoom: number;
}

/** What a page asks the person for. */
export interface BrowserAsk {
	/** Its number: the answer says it. */
	ask: number;
	/** The file, for one that is downloaded. */
	file: string;
	id: string;
	kind:
		| 'camera'
		| 'clipboard'
		| 'download'
		| 'location'
		| 'microphone'
		| 'notifications';
	/** The site that asks. */
	origin: string;
}

export type BrowserAction =
	'back' | 'find' | 'focus' | 'forward' | 'reload' | 'stop' | 'tools';

/** A key, by the number the system gives it. */
export interface BrowserKey {
	alt: boolean;
	code: number;
	ctrl: boolean;
	shift: boolean;
}

/** Pages of the web inside the app. They are given nothing of it, and no agent has them. */
export interface BrowserBridge {
	answer: (id: string, ask: number, isAllowed: boolean) => Promise<void>;
	/** Whether this system has a view for them. */
	available: () => Promise<boolean>;
	/** Forgets their sessions, cookies and history. */
	clear: () => Promise<void>;
	/** Closes a page; not one that is in another window by now. */
	close: (id: string) => Promise<void>;
	do: (id: string, action: BrowserAction) => Promise<void>;
	go: (id: string, url: string) => Promise<void>;
	/** The keys that are of the app while a page has the keyboard. */
	keys: (keys: readonly BrowserKey[]) => Promise<void>;
	onAsk: (handler: (ask: BrowserAsk) => void) => Promise<() => void>;
	onFocus: (handler: (of: { id: string }) => void) => Promise<() => void>;
	onKey: (
		handler: (pressed: { id: string; more: BrowserKey }) => void,
	) => Promise<() => void>;
	/** A page asks for another, that the person pressed. */
	onOpen: (
		handler: (asked: { id: string; more: string }) => void,
	) => Promise<() => void>;
	onState: (handler: (state: BrowserState) => void) => Promise<() => void>;
	/** Opens a page for a pane, or brings the one it has to this window. */
	open: (id: string, url: string) => Promise<void>;
	/** Puts it somewhere; with no place, it is not seen. */
	place: (id: string, place: BrowserPlace | null) => Promise<void>;
	/** A picture of it, as a `data:` address. */
	shot: (id: string) => Promise<string>;
	zoom: (id: string, zoom: number) => Promise<void>;
}

/** The languages spelling is checked in. */
export type SpellingLanguage = 'en' | 'es';

/** Where what is written is checked for spelling, and in which languages. */
export interface SpellingConfig {
	/** In the messages to the agents. */
	agents: boolean;
	/** In the comments and the texts of code. */
	code: boolean;
	commit: boolean;
	enabled: boolean;
	languages: SpellingLanguage[];
	/** In files of Markdown and plain text. */
	prose: boolean;
}

/** The words that are right besides the ones of the dictionaries. */
export interface SpellingWords {
	/** The folder of the project; empty out of one. */
	folder: string;
	/** The ones cSpell has of the project, which are only read. */
	others: readonly string[];
	own: readonly string[];
	project: readonly string[];
}

/** Whether words are well written: it is all done in this computer. */
export interface SpellingBridge {
	/** The words that are in none of the languages. */
	check: (
		words: readonly string[],
		languages: readonly SpellingLanguage[],
	) => Promise<string[]>;
	/** Adds a word to the ones of the person, or of the project of a path; or takes it out. */
	keep: (asked: {
		isKept: boolean;
		isProject: boolean;
		path: string | null;
		word: string;
	}) => Promise<SpellingWords>;
	/** What a word may have meant, the nearest first. */
	suggest: (
		word: string,
		languages: readonly SpellingLanguage[],
	) => Promise<string[]>;
	/** The words that are right for the person, and for the project of a path. */
	words: (path: string | null) => Promise<SpellingWords>;
}

/** The databases of the person. No agent is given any of this. */
/** What was asked for apart, to draw a schema. */
export type DbBlueprintPart =
	| 'enums'
	| 'indexes'
	| 'keys'
	| 'parameters'
	| 'routines';

/** What a schema is made of besides its columns. */
export interface DbBlueprint {
	enums: { name: string; schema: string; values: string[] }[];
	indexes: {
		columns: { text: string; isExpression?: boolean }[];
		isPrimary: boolean;
		isUnique: boolean;
		schema: string;
		table: string;
		name?: string;
	}[];
	keys: {
		columns: string[];
		schema: string;
		table: string;
		toColumns: string[];
		toSchema: string;
		toTable: string;
		onDelete?: string;
		onUpdate?: string;
	}[];
	/** What the server did not let be read. */
	missing: DbBlueprintPart[];
	/** Views, functions, procedures and triggers. */
	routines: {
		kind: string;
		name: string;
		parameters: { direction: string; name: string; type: string }[];
		schema: string;
		body?: string;
		on?: string;
		returns?: string;
	}[];
}

export interface DataBridge {
	jdbc: JdbcBridge;
	/** What a branch has besides its columns, to draw it. */
	blueprint: (id: string, path: readonly DbStep[]) => Promise<DbBlueprint>;
	/** Stops what an editor runs, or what the tree waits for. */
	cancel: (id: string, editor?: string) => Promise<boolean>;
	children: (id: string, path: readonly DbStep[]) => Promise<DbNode[]>;
	/** Closes the session of an editor, or all the ones of a connection. */
	close: (id: string, editor?: string) => Promise<void>;
	columns: (id: string, path: readonly DbStep[]) => Promise<DbTableColumns[]>;
	connect: (
		id: string,
		onStep?: (stage: DbStage) => void,
	) => Promise<DbServerInfo>;
	/** Changes some rows of a table, all or none, apart from what the editor has open. */
	edit: (
		ask: DbEdit & { editor: string; id: string; database?: string },
	) => Promise<DbEditOutcome>;
	/** The statements some changes are made with, to be read. */
	editText: (engine: DbEngine, edit: DbEdit) => Promise<string[]>;
	/** How a table is made. */
	ddl: (id: string, path: readonly DbStep[]) => Promise<string>;
	list: () => Promise<DbConnectionInfo[]>;
	odbcSources: () => Promise<OdbcSources>;
	remove: (id: string) => Promise<DbConnectionInfo[]>;
	run: (
		run: {
			/** Where its session is opened, when it is not where the connection begins. */
			database?: string;
			editor: string;
			id: string;
			options: DbRunOptions;
			script: string;
		},
		onEvent: (event: DbEvent) => void,
	) => Promise<void>;
	/** Keeps one. With no password the one it has stays; an empty one is forgotten. */
	save: (
		connection: DbConnection,
		password?: string,
	) => Promise<DbConnectionInfo[]>;
	split: (engine: DbEngine, script: string) => Promise<DbStatement[]>;
	test: (
		connection: DbConnection,
		password?: string,
		onStep?: (stage: DbStage) => void,
	) => Promise<DbServerInfo>;
	/** Leaves a connection that is being tried in its form, or opened in the tree. */
	stopOpening: (id: string, from: 'form' | 'tree') => Promise<void>;
	/** The machines of the settings of `ssh`. */
	sshHosts: () => Promise<string[]>;
}

/** Which folder the settings are in, and which one they will be in. */
export interface VaultState {
	/** The folder of the system, where the settings are when none was chosen. */
	base: string;
	/** The folder the app started with: empty when it is the one of the system. */
	folder: string;
	/** Whether there are sealed secrets in the folder it will start with. */
	hasSealed: boolean;
	/** Whether the one that was chosen is not there. */
	isMissing: boolean;
	/** The one it will start with next: another one until Vektora starts again. */
	next: string;
}

/**
 * The folder of the person their settings live in: one like any other, that may be a
 * repository. The values of the secrets go in it only sealed with words of the person.
 */
export interface VaultBridge {
	/** Makes a folder the one of the settings, from the next start. */
	choose: (
		folder: string,
	) => Promise<{ copied: string[]; hadSettings: boolean }>;
	/** Makes the folder a repository of its own. */
	gitInit: () => Promise<void>;
	/** Says where its repository is pushed to. */
	gitRemote: (url: string) => Promise<void>;
	/** Goes back to the folder of the system, from the next start. */
	leave: () => Promise<void>;
	/** Ends the app and starts it again, in the folder that was chosen. */
	restart: () => Promise<void>;
	/**
	 * Writes the secrets in the folder, sealed with the words, and the open sessions
	 * (tokens and cookies) when it is asked. Gives how many secrets.
	 */
	seal: (words: string, withSessions: boolean) => Promise<number>;
	state: () => Promise<VaultState>;
	/** Opens the sealed secrets of the folder with the words. Gives how many. */
	unseal: (words: string) => Promise<number>;
}

export interface Ipc {
	asks: AsksBridge;
	claude: ClaudeBridge;
	/** Many requests of `.http` files, run one after the other. */
	collections: CollectionsBridge;
	cookies: CookiesBridge;
	data: DataBridge;
	exports: ExportsBridge;
	drive: DriveBridge;
	editor: EditorBridge;
	files: FilesBridge;
	git: GitBridge;
	history: HistoryBridge;
	http: HttpBridge;
	kernels: KernelsBridge;
	/** The connections of the `.http` files that stay open. */
	live: LiveBridge;
	network: NetworkBridge;
	oauth: OauthBridge;
	pages: PagesBridge;
	prompts: PromptsBridge;
	regex: RegexBridge;
	schedule: ScheduleBridge;
	secrets: SecretsBridge;
	spelling: SpellingBridge;
	/** Pages of the web in a pane. */
	browser: BrowserBridge;
	/** The tools the person wrote for their agents. */
	tools: ToolsBridge;
	/** The folder of the person their settings live in. */
	vault: VaultBridge;
	window: WindowBridge;
	/** What the app is asked from outside the window: its tray, a folder given. */
	requests: {
		/** Told when there is something to take. */
		onAsked: (handler: () => void) => Promise<() => void>;
		/** What was asked; each thing is given once. */
		take: () => Promise<AppRequest[]>;
	};
	/** What to run in a terminal for a provider to work from a harness. */
	/** Tells the system of an agent that wants the person, as the settings allow. */
	agentAlert: (request: AgentAlertRequest) => Promise<void>;
	/** Stops following an agent whose terminal is gone. */
	agentEnd: (id: string) => Promise<void>;
	/** What a job in the background of an agent wrote; nothing until it writes. */
	agentJobOutput: (id: string, job: string) => Promise<AgentJobOutput | null>;
	agentPrepare: (request: AgentRequest) => Promise<AgentLaunch>;
	configGet: () => Promise<Config>;
	configInfo: () => Promise<ConfigInfo>;
	systemInfo: () => Promise<SystemInfo>;
	configSet: (config: Config) => Promise<Config>;
	/** Whether a path dropped on the window is something the app opens. */
	dropKind: (path: string) => Promise<'file' | 'folder' | 'none'>;
	/** Asks the person for a folder, with the dialog of the system; none when they leave it. */
	folderPick: () => Promise<string | null>;
	/** Asks the person for a file; none when they leave it. */
	filePick: () => Promise<string | null>;
	/** The fonts installed here; read when the settings ask. */
	fontsList: () => Promise<FontFamily[]>;
	/** The harnesses under the roots of the settings, read anew. */
	harnessList: () => Promise<Harness[]>;
	onAgentPanel: (handler: (panel: AgentPanel) => void) => Promise<() => void>;
	/** The page of the panel of an agent was written: it is loaded again. */
	onAgentPanelChanged: (handler: (id: string) => void) => Promise<() => void>;
	/** Told of an answer that has a quote, a code or a table. */
	onAgentAnswer: (
		handler: (answer: AgentAnswer) => void,
	) => Promise<() => void>;
	onAgentState: (handler: (state: AgentState) => void) => Promise<() => void>;
	/** Follows how much of the subscription is used, as agents are told. */
	onAgentUsage: (handler: (usage: AgentUsage) => void) => Promise<() => void>;
	/** Told when the settings change in another window. */
	onConfigChanged: (handler: (config: Config) => void) => Promise<() => void>;
	onPtyExit: (handler: (exit: PtyExit) => void) => Promise<() => void>;
	/** Told of a pane to go to, by its id: a click on a notice of the system. */
	onShowPane: (handler: (paneId: string) => void) => Promise<() => void>;
	/** Told when another window hands a tab to this one. */
	onTabAdopt: (handler: (tab: unknown) => void) => Promise<() => void>;
	/** Opens the server of a panel in the browser of the system. */
	panelOpen: (url: string) => Promise<void>;
	/** Drops the images pasted into terminals; tells what is left of them. */
	pasteClear: () => Promise<PasteKept>;
	/** What is kept of the images pasted into terminals. */
	pasteKept: () => Promise<PasteKept>;
	/** The paths of the files copied in the file manager; none when it holds something else. */
	clipboardFiles: () => Promise<string[]>;
	/** Keeps an image pasted into a terminal as a file, and gives its path. */
	pasteImage: (bytes: Uint8Array) => Promise<string>;
	/** What the app and each terminal take: memory and processor. */
	performance: () => Promise<Performance>;
	/** What went wrong with how the app is drawn, the last one last. */
	troubleList: () => Promise<Trouble[]>;
	troubleNote: (trouble: Trouble) => Promise<void>;
	/** What the line of a terminal can go on with, by where it is looked for. */
	completeLine: (
		id: number,
		ask: { sources: readonly string[]; word: string; folder?: string },
	) => Promise<Record<string, CompletionOffer[]>>;
	/** Which of the paths a terminal shows are there, each in its place. */
	ptyPaths: (
		id: number,
		words: readonly string[],
		folder?: string,
	) => Promise<Array<NamedPath | null>>;
	/** Keeps a line that was run, when the settings say so. */
	completeRemember: (
		id: number,
		line: string,
		folder?: string,
	) => Promise<void>;
	/** How many lines are kept. */
	completeKept: () => Promise<number>;
	completeForget: () => Promise<void>;
	/** Which of some programs this machine has. */
	completeInstalled: (names: readonly string[]) => Promise<string[]>;
	/** The files the person wrote for programs of their own, by name. */
	completeOwn: () => Promise<Record<string, string>>;
	/** The folder those files go in. */
	completeOwnFolder: () => Promise<string>;
	/** The ports the programs of the terminals listen on. */
	portsList: () => Promise<OpenPort[]>;
	/** The icon of the program of a shell profile, as an image; none when it has none. */
	profileIcon: (profileId: string) => Promise<string | null>;
	/** Which tools of the settings are installed here. */
	providersStatus: () => Promise<ProviderStatus[]>;
	/** The folder the process of a terminal is in, when the system tells. */
	ptyCwd: (id: number) => Promise<string | null>;
	/** Lets go of a terminal without ending it: the core keeps what it prints. */
	/**
	 * Says how many bytes of what a terminal printed were shown: the core sends no more
	 * than the window can take.
	 */
	ptyAck: (id: number, bytes: number) => Promise<void>;
	ptyDetach: (id: number) => Promise<void>;
	ptyKill: (id: number) => Promise<void>;
	ptyResize: (id: number, cols: number, rows: number) => Promise<void>;
	/** What a terminal runs the code of a folder with; none when the system does not tell. */
	ptyRuntime: (id: number, folder?: string) => Promise<ShellRuntime | null>;
	ptyWrite: (id: number, data: string) => Promise<void>;
	/** Tells the core the harnesses agents were started from last, for its tray. */
	recentAgentsSet: (ids: readonly string[]) => Promise<void>;
	sessionLoad: () => Promise<unknown>;
	sessionSave: (session: unknown) => Promise<void>;
	/** The terminals that run something besides their shell, by the id of each. */
	sessionsBusy: () => Promise<number[]>;
	/** Opens a window for a tab, where the pointer is. */
	tabDetach: (tab: unknown) => Promise<string>;
	/**
	 * Says what tab is being dragged out, or that none is any more; gives the window it
	 * is over, and whether the core draws it out of the windows.
	 */
	tabHover: (
		tab: CarriedTab | null,
	) => Promise<null | { isDrawn: boolean; target: null | string }>;
	/** Hands a tab to a window that is open. */
	tabSend: (tab: unknown, target: string) => Promise<void>;
	/**
	 * Writes a picture where the person says; whether they did. An SVG goes as its
	 * text, a PNG as base64.
	 */
	pictureSave: (
		name: string,
		kind: 'png' | 'svg',
		data: string,
	) => Promise<boolean>;
	/** Writes a theme where the person says; whether they did. */
	themeExport: (theme: ThemeFile) => Promise<boolean>;
	/** Sends a theme of the person to the bin. */
	themeRemove: (id: string) => Promise<void>;
	themeSave: (theme: ThemeFile) => Promise<void>;
	/** The colour themes of the person, read anew. */
	themesList: () => Promise<ThemeSource[]>;
	/** What the window had open in the last run. */
	/** The fonts VS Code is set to here; none when it has none, or is not installed. */
	/** «Open with Vektora» in the file manager; nothing outside of Windows. */
	explorerEntries: () => Promise<ExplorerEntries | null>;
	/** Puts one of its entries, with what it says, or takes it away. */
	explorerSet: (
		entry: 'classic' | 'modern',
		wanted: boolean,
		label: string,
	) => Promise<ExplorerEntries | null>;
	vscodeFonts: () => Promise<EditorFonts | null>;
	/** The settings as they come, before any is changed. */
	configFactory: () => Promise<Config>;
	/** The profiles of the VS Code of the person, the default one first. */
	vscodeProfiles: () => Promise<EditorProfile[]>;
	/** Ends what an earlier life of the page left running in the core. */
	workspaceReset: () => Promise<void>;
	/** Creates an agent the way a strategy says, and prepares its session. */
	agentCreate: (
		request: CreationRequest,
		providerId: string,
		accountId?: string,
	) => Promise<AgentLaunch>;
	/** Runs the command that checks a step of a flow, in its folder. */
	flowCheck: (
		folder: string,
		command: string,
		timeoutSeconds: number,
	) => Promise<Checked>;
	/** Starts the agent of a step with no terminal. */
	flowStepHeadless: (
		request: Required<Omit<AgentRequest, 'accountId' | 'mode' | 'resume'>> & {
			timeoutMinutes: number;
		},
	) => Promise<HeadlessStep>;
	/** Follows the commit messages agents write when they are asked for one. */
	onAgentCommitMessage: (
		handler: (written: WrittenMessage) => void,
	) => Promise<() => void>;
	/** Follows what the sessions of agents run with: model, effort and mode. */
	onAgentSession: (
		handler: (session: AgentSession) => void,
	) => Promise<() => void>;
	/** Follows the verdicts agents give of their step of a flow. */
	onAgentVerdict: (
		handler: (verdict: Verdict) => void,
	) => Promise<() => void>;
	/** Told of a dragged tab, and which window it is over; none when over no other. */
	onTabHover: (handler: (hover: TabHover) => void) => Promise<() => void>;
	/** Takes a terminal another window let go of: what it printed meanwhile, then the rest. */
	ptyAttach: (
		id: number,
		onData: (bytes: Uint8Array) => void,
	) => Promise<void>;
	ptySpawn: (
		options: SpawnOptions,
		onData: (bytes: Uint8Array) => void,
	) => Promise<number>;
}

/** What is kept of the images pasted into terminals. */
export interface PasteKept {
	/** What they weigh together. */
	bytes: number;
	count: number;
}
