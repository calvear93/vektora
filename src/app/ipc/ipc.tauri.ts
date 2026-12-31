import { Channel, invoke as invokeCore } from '@tauri-apps/api/core';
import { appErrorOf } from './app-error.ts';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
	type AgentPanel,
	type AgentAnswer,
	type AgentState,
	type AgentUsage,
	type CollectionEvent,
	type LoadEvent,
	type Config,
	type DbEvent,
	type DbStage,
	type JdbcStep,
	type ExportJob,
	type DeviceCode,
	type FolderChange,
	type Ipc,
	type KernelOutput,
	type LiveEvent,
	type PtyExit,
	type SaidPrompt,
	type ToDo,
	type Verdict,
	type WrittenMessage,
} from './ipc.model.ts';
import { dbErrorOf } from '../features/data/engines.ts';
import { type AgentSession, type TabHover } from './ipc.model.ts';

/** The name of the event of src-tauri/src/commands.rs. */
const PTY_EXIT_EVENT = 'pty://exit';
const AGENT_STATE_EVENT = 'agent://state';
const AGENT_PANEL_EVENT = 'agent://panel';
const AGENT_PANEL_CHANGED_EVENT = 'agent://panel-changed';
const CONFIG_EVENT = 'config://changed';
const TAB_ADOPT_EVENT = 'tab://adopt';
const TAB_HOVER_EVENT = 'tab://hover';
const WINDOWS_EVENT = 'windows://changed';
/** Told to the window that has something to take (`requests::EVENT`). */
const WATCH_EVENT = 'watch:changed';
const FILES_EVENT = 'watch:files';
const REQUEST_EVENT = 'vektora://request';
const SCHEDULE_EVENT = 'schedule://changed';
const EXPORT_EVENT = 'export://changed';
const EXPORT_GONE_EVENT = 'export://gone';
/** Something Claude asks changed (`commands::ASKS_EVENT`). */
const ASKS_EVENT = 'vektora://asks';
const DEVICE_EVENT = 'oauth://device';

/** Whether the app wears its dark side now. */
const isDark = () => document.documentElement.dataset.theme !== 'light';

/**
 * Calls a command of the core. What the core refuses comes back as text: it is made
 * an error, so whoever asked can show the reason.
 *
 * @param command - the command
 * @param args - its arguments
 *
 * @returns what the command gives
 */
const invoke = async <T>(
	command: string,
	// bytes go as the body of the request itself, not as text
	args?: Record<string, unknown> | Uint8Array,
) => {
	try {
		return await invokeCore<T>(command, args);
	} catch (error) {
		throw appErrorOf(error);
	}
};

/**
 * Calls a command of the databases, whose refusals come with their kind and their place.
 *
 * @param command - the command
 * @param args - its arguments
 *
 * @returns what the command gives
 */
const invokeData = async <T>(
	command: string,
	args?: Record<string, unknown>,
) => {
	try {
		return await invokeCore<T>(command, args);
	} catch (error) {
		const { message } = dbErrorOf(error);

		throw Object.assign(
			new Error(message),
			typeof error === 'object' ? error : {},
		);
	}
};

/** What the pages of this window tell: a listener with no window said hears the others. */
const ofPages = <Told>(name: string, handler: (told: Told) => void) =>
	getCurrentWebviewWindow().listen<Told>(`browser://${name}`, (event) =>
		handler(event.payload),
	);

/**
 * The bridge to the Rust core, inside the app.
 *
 * @returns the bridge
 */
export const createTauriIpc = (): Ipc => ({
	asks: {
		answer: (id, answer) => invoke('link_answer', { id, answer }),
		list: () => invoke('link_asks'),
		onChanged: (handler) => listen(ASKS_EVENT, () => handler()),
	},
	claude: {
		account: (accountId) => invoke('claude_account', { accountId }),
		commands: (dir, accountId) =>
			invoke('claude_commands', { accountId, dir }),
		options: (accountId) => invoke('claude_options', { accountId }),
		plugin: (accountId) => invoke('claude_plugin_state', { accountId }),
		pluginChange: (install, accountId) =>
			invoke('claude_plugin_change', { accountId, install }),
		wearTheme: (theme) => invoke('claude_theme_wear', { theme }),
		test: (folder, name, accountId) =>
			invoke('claude_server_test', { accountId, folder, name }),
		usage: (accountId) => invoke('usage_report', { accountId }),
		view: (folder, accountId) =>
			invoke('claude_view', { accountId, folder }),
		setOptions: (changes, seen, accountId) =>
			invoke('claude_options_write', { accountId, changes, seen }),
		change: (folder, change, accountId) =>
			invoke('claude_server_change', { accountId, change, folder }),
	},
	collections: {
		cancel: (id) => invoke('http_cancel', { id }),
		load: (run, onEvent) =>
			invoke('http_load_run', {
				onEvent: new Channel<LoadEvent>(onEvent),
				run,
			}),
		run: (run, onEvent) =>
			invoke('http_collection_run', {
				onEvent: new Channel<CollectionEvent>(onEvent),
				run,
			}),
		write: (report, format) =>
			invoke('http_collection_write', { format, report }),
	},
	exports: {
		folder: () => invoke('export_folder'),
		list: () => invoke('export_list'),
		onChanged: (handler) =>
			listen<ExportJob>(EXPORT_EVENT, ({ payload }) => handler(payload)),
		onGone: (handler) =>
			listen<string>(EXPORT_GONE_EVENT, ({ payload }) => handler(payload)),
		pause: (id) => invoke('export_pause', { id }),
		pick: (file) => invoke('export_pick', { file }),
		plan: (id, path) => invokeData('export_plan', { id, path }),
		preview: (spec) => invokeData('export_preview', { spec }),
		remove: (id) => invoke('export_remove', { id }),
		resume: (id, again) => invokeData('export_resume', { again, id }),
		start: (spec) => invokeData('export_start', { spec }),
	},
	data: {
		jdbc: {
			download: (config, id, version, onStep) =>
				invokeData('jdbc_download', {
					config,
					id,
					onStep: new Channel<JdbcStep>(onStep),
					version,
				}),
			java: (config, onStep) =>
				invokeData('jdbc_java', {
					config,
					onStep: new Channel<JdbcStep>(onStep),
				}),
			sourcePassword: (source, password) =>
				invokeData('jdbc_source_password', { password, source }),
			state: (config) => invokeData('jdbc_state', { config }),
			trust: (config, jar) => invokeData('jdbc_trust', { config, jar }),
			versions: (config, id) =>
				invokeData('jdbc_versions', { config, id }),
		},
		cancel: (id, editor) => invokeData('db_cancel', { editor, id }),
		children: (id, path) => invokeData('db_children', { id, path }),
		close: (id, editor) => invokeData('db_close', { editor, id }),
		blueprint: (id, path) => invokeData('db_blueprint', { id, path }),
		columns: (id, path) => invokeData('db_columns', { id, path }),
		connect: (id, onStep) =>
			invokeData('db_connect', {
				id,
				onStep: new Channel<DbStage>(onStep),
			}),
		ddl: (id, path) => invokeData('db_ddl', { id, path }),
		edit: (ask) => invokeData('db_edit', { ask }),
		editText: (engine, edit) =>
			invokeData('db_edit_text', { edit, engine }),
		list: () => invokeData('db_list'),
		odbcSources: () => invokeData('db_odbc_sources'),
		remove: (id) => invokeData('db_remove', { id }),
		run: (run, onEvent) =>
			invokeData('db_run', {
				onEvent: new Channel<DbEvent>(onEvent),
				run,
			}),
		save: (connection, password) =>
			invokeData('db_save', { connection, password }),
		split: (engine, script) => invokeData('db_split', { engine, script }),
		sshHosts: () => invokeData('db_ssh_hosts'),
		stopOpening: (id, from) =>
			invokeData('db_test_stop', {
				id: from === 'tree' ? `open:${id}` : id,
			}),
		test: (connection, password, onStep) =>
			invokeData('db_test', {
				connection,
				onStep: new Channel<DbStage>(onStep),
				password,
			}),
	},
	cookies: {
		list: (environment) => invoke('cookies_list', { environment }),
		clear: (environment, domain) =>
			invoke('cookies_clear', { domain, environment }),
		remove: (environment, { domain, name, path }) =>
			invoke('cookie_remove', {
				cookie: { domain, name, path },
				environment,
			}),
		save: (environment, cookie, before) =>
			invoke('cookie_save', { before, cookie, environment }),
	},
	drive: {
		path: (dir, path) => invoke('link_path', { dir, path }),
		done: (id, told) =>
			invoke(
				'link_done',
				'error' in told ? { id, error: told.error } : { id, told },
			),
		onDo: (handler) =>
			listen<ToDo>('vektora://do', ({ payload }) => handler(payload)),
	},
	editor: {
		connected: () => invoke('editor_connected'),
		seen: (readers, seen) => invoke('editor_seen', { readers, seen }),
		onChanged: (handler) =>
			listen<string[]>('vektora://editor', ({ payload }) =>
				handler(payload),
			),
	},
	files: {
		create: (path, isDir) => invoke('fs_create', { isDir, path }),
		ignored: (dir) => invoke('fs_ignored', { dir }),
		vscode: (dir) => invoke('fs_vscode', { dir }),
		vscodeTasks: (dir) => invoke('fs_vscode_tasks', { dir }),
		list: (dir) => invoke('fs_list', { dir }),
		openExternal: (url) => invoke('open_external', { url }),
		places: () => invoke('fs_places'),
		put: (from, to, how) => invoke('fs_put', { ...how, from, to }),
		read: (path) => invoke('fs_read', { path }),
		readImage: (path) => invoke('fs_read_image', { path }),
		stamp: (path) => invoke('fs_stamp', { path }),
		rename: (from, to) => invoke('fs_rename', { from, to }),
		reveal: (path) => invoke('fs_reveal', { path }),
		root: (dir) => invoke('fs_root', { dir }),
		trash: (path) => invoke('fs_trash', { path }),
		walk: (root) => invoke('fs_walk', { root }),
		watch: (dir) => invoke('fs_watch', { dir }),
		write: (path, text, stamp) =>
			invoke<string>('fs_write', { path, stamp, text }),
		onChanged: (handler) =>
			getCurrentWebviewWindow().listen<FolderChange>(
				FILES_EVENT,
				({ payload }) => handler(payload),
			),
		search: (root, query, after) =>
			invoke('fs_search', { after, query, root }),
	},
	git: {
		act: (dir, action) => invoke('git_act', { action, dir }),
		addWorktree: (dir, name) => invoke('git_worktree_add', { dir, name }),
		base: (path) => invoke('git_base', { path }),
		stageBase: (path, base, text) =>
			invoke('git_base_stage', { base, path, text }),
		blame: (path, at, was) => invoke('git_blame', { path, at, was }),
		textAt: (path, at, was) => invoke('git_text_at', { path, at, was }),
		cancel: () => invoke('git_cancel'),
		branches: (dir) => invoke('git_branches', { dir }),
		commit: (dir, message) => invoke('git_commit', { dir, message }),
		commitFiles: (dir, hash) => invoke('git_commit_files', { dir, hash }),
		commitSummary: (dir, hash) =>
			invoke('git_commit_summary', { dir, hash }),
		conflict: (dir, path) => invoke('git_conflict', { dir, path }),
		counts: (dir, untracked) => invoke('git_counts', { dir, untracked }),
		createBranch: (dir, name) => invoke('git_create_branch', { dir, name }),
		discard: (dir, paths) => invoke('git_discard', { dir, paths }),
		graph: (dir, limit, skip) => invoke('git_graph', { dir, limit, skip }),
		log: (dir, limit, skip) => invoke('git_log', { dir, limit, skip }),
		message: (dir, hash) => invoke('git_message', { dir, hash }),
		push: (dir) => invoke('git_push', { dir }),
		stage: (dir, paths) => invoke('git_stage', { dir, paths }),
		stash: (dir, message) => invoke('git_stash', { dir, message }),
		stashes: (dir) => invoke('git_stashes', { dir }),
		stashFiles: (dir, index) => invoke('git_stash_files', { dir, index }),
		status: (dir) => invoke('git_status', { dir }),
		switchBranch: (dir, name) => invoke('git_switch', { dir, name }),
		unstage: (dir, paths) => invoke('git_unstage', { dir, paths }),
		watch: (dir) => invoke('git_watch', { dir }),
		worktrees: (dir) => invoke('git_worktrees', { dir }),
		writePart: (part) => invoke('git_write_part', { ...part }),
		commitMessage: (dir, providerId) =>
			invoke('git_commit_message', { providerId, dir }),
		fileLog: (dir, path, limit, skip) =>
			invoke('git_file_log', { dir, limit, path, skip }),
		mergeProposal: (dir, path, providerId, clash) =>
			invoke('git_merge_proposal', { providerId, clash, dir, path }),
		onChanged: (handler) =>
			getCurrentWebviewWindow().listen<FolderChange>(
				WATCH_EVENT,
				({ payload }) => handler(payload),
			),
		removeWorktree: (dir, path) =>
			invoke('git_worktree_remove', { dir, path }),
		resolve: (dir, path, resolution) =>
			invoke('git_resolve', { dir, path, resolution }),
		versions: (dir, path, source, originalPath) =>
			invoke('git_versions', { dir, originalPath, path, source }),
	},
	history: {
		clear: (path) => invoke('history_clear', { path }),
		files: (dir) => invoke('history_files', { dir }),
		restore: (path, id) => invoke('history_restore', { id, path }),
		text: (path, id) => invoke('history_text', { id, path }),
		versions: (path) => invoke('history_versions', { path }),
	},
	http: {
		cancel: (id) => invoke('http_cancel', { id }),
		session: (environment) => invoke('http_session', { environment }),
		forgetSession: (environment) =>
			invoke('http_session_forget', { environment }),
		run: (run, onLive) =>
			invoke('http_run', {
				onLive: new Channel<LiveEvent[]>(onLive),
				run: { ...run, follows: onLive !== undefined },
			}),
	},
	kernels: {
		end: (id) => invoke('kernel_end', { id }),
		find: (runtime, folder) => invoke('kernel_find', { folder, runtime }),
		stop: (id) => invoke('kernel_stop', { id }),
		run: (run, onOutput) =>
			invoke('kernel_run', {
				onOutput: new Channel<KernelOutput[]>(onOutput),
				run,
			}),
	},
	live: {
		close: (id) => invoke('live_close', { id }),
		send: (id, message) => invoke('live_send', { id, message }),
		services: (run) => invoke('live_services', { run }),
		open: (run, onEvent) =>
			invoke('live_open', {
				onEvent: new Channel<LiveEvent[]>(onEvent),
				run,
			}),
	},
	network: {
		authorities: (file) => invoke('network_authorities', { file }),
		accept: (fingerprints, isAccepted) =>
			invoke('network_accept', { fingerprints, isAccepted }),
		certificate: (certificate) =>
			invoke('network_certificate', { certificate }),
		hasProxyPassword: (proxy) =>
			invoke('network_has_proxy_password', { proxy }),
		setPassphrase: (certificate, passphrase) =>
			invoke('network_passphrase', { certificate, passphrase }),
		setProxyPassword: (proxy, password) =>
			invoke('network_proxy_password', { password, proxy }),
	},
	oauth: {
		list: (environment) => invoke('oauth_list', { environment }),
		cancel: (environment, name) =>
			invoke('oauth_cancel', { environment, name }),
		forget: (environment, name) =>
			invoke('oauth_forget', { environment, name }),
		login: (environment, name) =>
			invoke('oauth_login', { environment, name }),
		onDevice: (handler) =>
			getCurrentWebviewWindow().listen<DeviceCode>(
				DEVICE_EVENT,
				({ payload }) => handler(payload),
			),
	},
	pages: {
		browse: (path) => invoke('page_browse', { path }),
		close: (key) => invoke('page_close', { key }),
		open: (path) => invoke('page_open', { path }),
		setStore: (key, store) => invoke('page_store', { key, store }),
		stamp: (key, path) => invoke('page_stamp', { key, path }),
		setDraft: (key, path, text) =>
			invoke('page_draft', { key, path, text }),
		setOnline: (key, path, isOnline) =>
			invoke('page_online', { isOnline, key, path }),
	},
	regex: {
		run: (ask) => invoke('regex_icu_run', { ask }),
		version: () => invoke('regex_icu_version'),
	},
	browser: {
		available: () => invoke('browser_available'),
		clear: () => invoke('browser_clear'),
		close: (id) => invoke('browser_close', { id }),
		do: (id, action) => invoke('browser_do', { action, id }),
		go: (id, url) => invoke('browser_go', { id, url }),
		keys: (keys) => invoke('browser_keys', { keys }),
		onAsk: (handler) => ofPages('ask', handler),
		onFocus: (handler) => ofPages('focus', handler),
		onKey: (handler) => ofPages('key', handler),
		onOpen: (handler) => ofPages('open', handler),
		onState: (handler) => ofPages('state', handler),
		open: (id, url) => invoke('browser_open', { id, url }),
		place: (id, place) => invoke('browser_place', { id, place }),
		shot: (id) => invoke('browser_shot', { id }),
		zoom: (id, zoom) => invoke('browser_zoom', { id, zoom }),
		answer: (id, ask, isAllowed) =>
			invoke('browser_answer', { ask, id, isAllowed }),
	},
	spelling: {
		check: (words, languages) =>
			invoke('spelling_check', { languages, words }),
		keep: (asked) => invoke('spelling_keep', { ...asked }),
		suggest: (word, languages) =>
			invoke('spelling_suggest', { languages, word }),
		words: (path) => invoke('spelling_words', { path }),
	},
	prompts: {
		onSaid: (handler) =>
			listen<SaidPrompt>('agent://prompt', (event) =>
				handler(event.payload),
			),
		forget: (at) => invoke('prompts_forget', { at }),
		list: (withClaude) => invoke('prompts_list', { withClaude }),
		replies: (cwd) => invoke('prompts_replies', { cwd }),
	},
	requests: {
		// sent to one window: the one the person is on. Any window hears what is
		// listened for with no window said, and each would take the request
		onAsked: (handler) =>
			getCurrentWebviewWindow().listen(REQUEST_EVENT, () => handler()),
		take: () => invoke('requests_take'),
	},
	schedule: {
		clear: () => invoke('runs_clear'),
		continue: (id) => invoke('run_continue', { id, isDark: isDark() }),
		info: () => invoke('schedule_info'),
		log: (id) => invoke('run_log', { id }),
		onChanged: (handler) => listen(SCHEDULE_EVENT, () => handler()),
		preview: (cron) => invoke('cron_preview', { cron }),
		run: (id) => invoke('task_run', { id }),
		runs: () => invoke('runs_list'),
		setLanguage: (language) => invoke('language_set', { language }),
		stop: (id) => invoke('run_stop', { id }),
	},
	secrets: {
		delete: (name) => invoke('secret_delete', { name }),
		list: () => invoke('secrets_list'),
		save: (secret, value) => invoke('secret_save', { secret, value }),
	},
	tools: {
		create: (name) => invoke('tool_create', { name }),
		list: () => invoke('tools_list'),
		call: (file, input, folder) =>
			invoke('tool_call', { file, folder, input }),
	},
	vault: {
		choose: (folder) => invoke('home_choose', { folder }),
		gitInit: () => invoke('home_git_init'),
		gitRemote: (url) => invoke('home_git_remote', { url }),
		leave: () => invoke('home_leave'),
		restart: () => invoke('app_restart'),
		seal: (words, withSessions) =>
			invoke('home_seal', { withSessions, words }),
		state: () => invoke('home_state'),
		unseal: (words) => invoke('home_unseal', { words }),
	},
	window: {
		label: getCurrentWindow().label,
		at: () => invoke('window_at'),
		claim: () => invoke('window_claim'),
		close: () => getCurrentWindow().close(),
		destroy: () => getCurrentWindow().destroy(),
		list: () => invoke('window_list'),
		minimize: () => getCurrentWindow().minimize(),
		onChanged: (handler) => listen(WINDOWS_EVENT, () => handler()),
		setTheme: (theme) => invoke('window_theme', { dark: theme === 'dark' }),
		setZoom: (factor) => getCurrentWebview().setZoom(factor),
		isMaximized: () => getCurrentWindow().isMaximized(),
		toggleMaximize: () => getCurrentWindow().toggleMaximize(),
		onCloseRequested: (handler) =>
			getCurrentWindow().onCloseRequested((event) => {
				event.preventDefault();
				handler();
			}),
		onFileDrop: (handler) => {
			// only what comes in tells how many they are
			let count = 0;

			return getCurrentWebview().onDragDropEvent(({ payload }) => {
				if (payload.type === 'leave') return handler({ type: 'leave' });

				// the system tells it in pixels of the screen, and the page has its own
				const point = {
					x: payload.position.x / devicePixelRatio,
					y: payload.position.y / devicePixelRatio,
				};

				if (payload.type === 'drop')
					return handler({
						...point,
						paths: payload.paths,
						type: 'drop',
					});
				if (payload.type === 'enter') count = payload.paths.length;

				handler({ ...point, count, type: 'over' });
			});
		},
		// shown is not in front: without the focus, nothing typed reaches the page
		show: async () => {
			await getCurrentWindow().show();
			await getCurrentWindow().setFocus();
		},
	},
	agentAlert: (request) => invoke('agent_alert', { ...request }),
	agentEnd: (id) => invoke('agent_end', { id }),
	agentJobOutput: (id, job) => invoke('agent_job_output', { id, job }),
	configGet: () => invoke('config_get'),
	configInfo: () => invoke('config_info'),
	systemInfo: () => invoke('system_info'),
	configSet: (config) => invoke('config_set', { config }),
	dropKind: (path) => invoke('drop_kind', { path }),
	flowStepHeadless: (request) => invoke('flow_step_headless', { ...request }),
	filePick: () => invoke('file_pick'),
	folderPick: () => invoke('folder_pick'),
	fontsList: () => invoke('fonts_list'),
	harnessList: () => invoke('harness_list'),
	panelOpen: (url) => invoke('panel_open', { url }),
	pasteClear: () => invoke('paste_clear'),
	clipboardFiles: () => invoke('clipboard_files'),
	pasteImage: (bytes) => invoke('paste_image', bytes),
	pasteKept: () => invoke('paste_kept'),
	performance: () => invoke('performance'),
	troubleList: () => invoke('trouble_list'),
	troubleNote: (trouble) => invoke('trouble_note', { trouble }),
	completeLine: (id, ask) => invoke('complete_line', { ask, id }),
	ptyPaths: (id, words, folder) =>
		invoke('pty_paths', { folder, id, words }),
	completeRemember: (id, line, folder) =>
		invoke('complete_remember', { folder, id, line }),
	completeKept: () => invoke('complete_kept'),
	completeForget: () => invoke('complete_forget'),
	completeInstalled: (names) => invoke('complete_installed', { names }),
	completeOwn: () => invoke('complete_own'),
	completeOwnFolder: () => invoke('complete_own_folder'),
	portsList: () => invoke('ports_list'),
	profileIcon: (profileId) => invoke('profile_icon', { profileId }),
	providersStatus: () => invoke('providers_status'),
	ptyCwd: (id) => invoke('pty_cwd', { id }),
	ptyAck: (id, bytes) => invoke('pty_ack', { bytes, id }),
	ptyDetach: (id) => invoke('pty_detach', { id }),
	ptyKill: (id) => invoke('pty_kill', { id }),
	ptyResize: (id, cols, rows) => invoke('pty_resize', { id, cols, rows }),
	ptyRuntime: (id, folder) => invoke('pty_runtime', { id, folder }),
	ptyWrite: (id, data) => invoke('pty_write', { id, data }),
	recentAgentsSet: (ids) => invoke('recent_agents_set', { ids }),
	sessionLoad: () => invoke('session_load'),
	sessionSave: (session) => invoke('session_save', { session }),
	sessionsBusy: () => invoke('sessions_busy'),
	tabDetach: (payload) => invoke('tab_detach', { payload }),
	tabHover: (tab) => invoke('tab_hover', { tab }),
	tabSend: (payload, target) => invoke('tab_send', { payload, target }),
	pictureSave: (name, kind, data) =>
		invoke('picture_save', { data, kind, name }),
	themeExport: (theme) => invoke('theme_export', { theme }),
	themeRemove: (id) => invoke('theme_remove', { id }),
	themeSave: (theme) => invoke('theme_save', { theme }),
	themesList: () => invoke('themes_list'),
	explorerEntries: () => invoke('explorer_entries'),
	explorerSet: (entry, wanted, label) =>
		invoke('explorer_set', { entry, label, wanted }),
	configFactory: () => invoke('config_factory'),
	vscodeFonts: () => invoke('vscode_fonts'),
	vscodeProfiles: () => invoke('vscode_profiles'),
	workspaceReset: () => invoke('workspace_reset'),
	agentCreate: (request, providerId, accountId) =>
		invoke('agent_create', {
			accountId,
			isDark: isDark(),
			providerId,
			request,
		}),
	agentPrepare: (request) =>
		invoke('agent_prepare', {
			...request,
			// Claude is told which of its themes goes with the one of the app
			isDark: isDark(),
		}),
	flowCheck: (folder, command, timeoutSeconds) =>
		invoke('flow_check', { command, folder, timeoutSeconds }),
	onAgentCommitMessage: (handler) =>
		listen<WrittenMessage>('agent://commit-message', (event) =>
			handler(event.payload),
		),
	onAgentPanel: (handler) =>
		listen<AgentPanel>(AGENT_PANEL_EVENT, (event) =>
			handler(event.payload),
		),
	onAgentPanelChanged: (handler) =>
		listen<string>(AGENT_PANEL_CHANGED_EVENT, (event) =>
			handler(event.payload),
		),
	onAgentSession: (handler) =>
		listen<AgentSession>('agent://session', (event) =>
			handler(event.payload),
		),
	onAgentState: (handler) =>
		listen<AgentState>(AGENT_STATE_EVENT, (event) =>
			handler(event.payload),
		),
	onAgentAnswer: (handler) =>
		listen<AgentAnswer>('agent://answer', (event) =>
			handler(event.payload),
		),
	onAgentUsage: (handler) =>
		listen<AgentUsage>('agent://usage', (event) => handler(event.payload)),
	onAgentVerdict: (handler) =>
		listen<Verdict>('agent://verdict', (event) => handler(event.payload)),
	// what is sent to this window alone is heard on the window: a listener of the
	// whole app would hear what is meant for the others too
	onConfigChanged: (handler) =>
		getCurrentWebviewWindow().listen<Config>(CONFIG_EVENT, (event) =>
			handler(event.payload),
		),
	onPtyExit: (handler) =>
		listen<PtyExit>(PTY_EXIT_EVENT, (event) => handler(event.payload)),
	onShowPane: (handler) =>
		listen<string>('vektora://show-pane', (event) =>
			handler(event.payload),
		),
	onTabAdopt: (handler) =>
		getCurrentWebviewWindow().listen<unknown>(TAB_ADOPT_EVENT, (event) =>
			handler(event.payload),
		),
	onTabHover: (handler) =>
		listen<TabHover>(TAB_HOVER_EVENT, (event) => handler(event.payload)),
	ptyAttach: (id, onData) => {
		const channel = new Channel<ArrayBuffer>((bytes) =>
			onData(new Uint8Array(bytes)),
		);

		return invoke('pty_attach', { id, onData: channel });
	},
	ptySpawn: (options, onData) => {
		// the output of a terminal comes as raw bytes, not JSON
		const channel = new Channel<ArrayBuffer>((bytes) =>
			onData(new Uint8Array(bytes)),
		);

		return invoke('pty_spawn', { onData: channel, options });
	},
});
