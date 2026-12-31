import {
	TEXT_ACTIONS,
	TEXT_FAMILIES,
	type TextAction,
} from '../../shortcuts/text-actions.ts';
import { FAMILY_ICONS } from '../../shortcuts/text-icons.ts';
import { type SectionId } from '../../settings/sections.model.ts';
import { type Density, type IconName, type IconTileColor } from '#libs/ui-core';
import { type ReactNode } from 'react';
import { type AppTexts } from '../../../i18n/en.ts';
import { type ShellProfile } from '../../../ipc/ipc.model.ts';
import {
	type Layout,
	type Side,
	sideOf,
	SIDES,
	type TabsLayout,
	VIEW_IDS,
	type ViewId,
} from '../../../layout/layout.model.ts';
import {
	NOTEBOOK_LANGUAGES,
	type NotebookLanguage,
} from '../../viewers/notebook/notebook.model.ts';
import { type GitCommands } from '../../git/git-commands.hook.ts';
import { type Edge } from '../../workspace/pane-layout.model.ts';
import { type SearchItem } from '../omnisearch.model.ts';

const DENSITIES: readonly Density[] = ['compact', 'normal', 'touch'];

const TAB_LAYOUTS: readonly TabsLayout[] = ['rail', 'side', 'top'];

const EDGES: readonly Edge[] = ['left', 'right', 'top', 'bottom'];

/** What the commands are made from. */
export interface CommandSources {
	/** The shell a new tab opens with. */
	defaultShellId?: string;
	/** Whether the current tab has room for another pane. */
	canSplit: boolean;
	/** How many closed tabs can be opened again. */
	closedTabs: number;
	/** How much room the interface gives to everything. */
	density: Density;
	/** The shortcut of each action, as a person reads it. */
	keys: Readonly<Record<string, string | undefined>>;
	layout: TabsLayout;
	/** Where the views of the side bars live. */
	panels: Layout;
	/** How many panes the current tab has. */
	panes: number;
	shells: readonly ShellProfile[];
	/** Whether the current tab has a star. */
	isStarred?: boolean;
	/** How many tabs are open. */
	tabs: number;
	/** The tasks an agent can be asked to run now, and the ones that are running. */
	tasks: ReadonlyArray<{ id: string; isRunning: boolean; name: string }>;
	texts: AppTexts;
	/** The bar the current tab is in, when it is in one. */
	dock?: Side;
	/** What is drawn beside a shell for its icon. */
	drawShell?: (shell: ShellProfile) => ReactNode;
}

/** What the commands do. */
export interface CommandHandlers {
	/** Formats the current document; nothing when it cannot be. */
	answerNext: () => void;
	closePane: () => void;
	/** Moves the current pane to an edge of its tab. */
	movePane: (edge: Edge) => void;
	/** Takes the current tab to a bar, or back among the tabs. */
	moveTab: (side: Side | undefined) => void;
	moveView: (view: ViewId, side: Side) => void;
	/** Opens the draft of a notebook. */
	newNotebook: (language: NotebookLanguage) => void;
	/** Opens the draft of a request, to write and send. */
	newRequest: () => void;
	/** Opens a page of the web; not there where the system has no view for it. */
	newPage?: () => void;
	/** Opens a panel to write and try an expression. */
	newRegex: () => void;
	newTab: (shell: ShellProfile) => void;
	/** Opens the window of the agents. */
	newAgent: () => void;
	/** Opens the window of the flows. */
	flows: () => void;
	nextAgent: () => void;
	nextTab: () => void;
	/** Gives the current pane a tab of its own. */
	popPane: () => void;
	previousTab: () => void;
	/** What was asked to the agents. */
	prompts: () => void;
	/** The versions the app keeps of the files. */
	fileHistory: () => void;
	renameTab: () => void;
	/** Opens the last closed tab again. */
	reopenTab: () => void;
	/** Back to what was on show before, or on again. */
	stepVisit: (by: -1 | 1) => void;
	/** Gives the current tab its star, or takes it. */
	starTab: () => void;
	resetLayout: () => void;
	/** Runs a task now, once the person says so. */
	runTask: (taskId: string) => void;
	setDensity: (density: Density) => void;
	setLayout: (layout: TabsLayout) => void;
	settings: (section?: SectionId) => void;
	/** Splits the current pane, with the usual shell or with one. */
	split: (shell?: ShellProfile) => void;
	splitDown: () => void;
	/** What VS Code has, to take a part of it. */
	importVscode: () => void;
	taskHistory: () => void;
	toggleAgents: () => void;
	/** Opens or closes a bar. */
	toggleBar: (side: Side) => void;
	toggleFiles: () => void;
	toggleGit: () => void;
	toggleData: () => void;
	toggleHttp: () => void;
	zoomIn: () => void;
	zoomOut: () => void;
	zoomPane: () => void;
	zoomReset: () => void;
	/** Writes a message to the agent on show; nothing with none. */
	compose?: () => void;
	formatDocument?: () => void;
	/** Goes to a word left in the comments of the file; not with no file on show. */
	goToAnchor?: () => void;
	/** Writes what is chosen in the file in another way. */
	changeText?: (action: TextAction) => void;
	/** Puts the keys of the JSON on show in order. */
	sortKeys?: () => void;
	/** Puts what is chosen in the file inside something. */
	surround?: () => void;
	/** Opens Claude in a folder of its own of the repository; not in none. */
	openApart?: () => void;
	/** What is asked of the remote of the repository on show; not in none. */
	git?: GitCommands;
}

/**
 * Everything the app can be told to do: what a terminal can, the view, requests, the
 * tasks and the layout.
 *
 * @param sources - what the app has: shells, tasks, shortcuts
 * @param handlers - what each command does
 *
 * @returns the commands
 */
export const commandItems = (
	{
		defaultShellId,
		canSplit,
		closedTabs,
		density,
		dock,
		drawShell,
		isStarred,
		keys,
		layout,
		panels,
		panes,
		shells,
		tabs,
		tasks,
		texts,
	}: CommandSources,
	handlers: CommandHandlers,
): SearchItem[] => {
	const { commands, quick, search } = texts;
	const bars = texts.layout;
	const hasTabs = tabs > 0;
	/** The commands of a group: each with its own, and what they share. */
	const group =
		(detail: string, color: IconTileColor = 'graphite') =>
		(
			id: string,
			icon: IconName,
			label: string,
			run: () => void,
			more: Partial<SearchItem> = {},
		): SearchItem => ({
			id,
			action: search.actions.run,
			color,
			detail,
			icon,
			kind: 'command',
			label,
			run,
			scope: 'commands',
			...more,
		});
	const terminal = group(commands.groupTerminal);
	const view = group(commands.groupView);
	const task = group(quick.groupTasks, 'blue');
	const bar = group(bars.group);
	/** One that talks to the remote: told, and off, when it cannot be done now. */
	const remote = (
		id: string,
		icon: IconName,
		label: string,
		run: (() => void) | undefined,
		hint: string | undefined,
	) =>
		group('Git', 'orange')(id, icon, label, () => run?.(), {
			disabled: !run,
			keys: hint,
			keywords: ['git', 'remote', 'remoto'],
		});

	return [
		...shells.map((shell) =>
			terminal(
				`terminal:${shell.id}`,
				'terminal',
				commands.newTerminal(shell.label),
				() => handlers.newTab(shell),
				{
					action: search.actions.open,
					keys: shell.id === defaultShellId ? keys.newTab : undefined,
					keywords: [shell.command],
					leading: drawShell?.(shell),
					name: shell.label,
					...(canSplit && {
						alternative: {
							label: commands.splitTerminal,
							run: () => handlers.split(shell),
						},
					}),
				},
			),
		),
		terminal(
			'split',
			'columns',
			commands.splitTerminal,
			() => handlers.split(),
			{ disabled: !canSplit, keys: keys.split },
		),
		terminal('split-down', 'layers', quick.splitDown, handlers.splitDown, {
			disabled: !canSplit,
		}),
		// a pane that is alone has nowhere to move to
		...(panes > 1
			? [
					...EDGES.map((edge) =>
						terminal(
							`move-pane-${edge}`,
							'columns',
							quick.movePane[edge],
							() => handlers.movePane(edge),
						),
					),
					terminal(
						'pop-pane',
						'external-link',
						quick.popPane,
						handlers.popPane,
					),
				]
			: []),
		...(handlers.formatDocument
			? [
					view(
						'format-document',
						'wand-sparkles',
						quick.formatDocument,
						handlers.formatDocument,
						{ keys: keys.formatDocument },
					),
				]
			: []),
		...(handlers.surround
			? [
					view(
						'surround',
						'braces',
						texts.viewers.tools.surround,
						handlers.surround,
						{
							keywords: [
								'wrap',
								'quotes',
								'comillas',
								'if',
								'try',
							],
						},
					),
				]
			: []),
		...(handlers.sortKeys
			? [
					view(
						'sort-keys',
						'sort',
						texts.viewers.tools.sortKeys,
						handlers.sortKeys,
					),
				]
			: []),
		...(handlers.changeText
			? TEXT_FAMILIES.flatMap((family) =>
					TEXT_ACTIONS[family].map((action) =>
						group(texts.viewers.tools.text.title, 'purple')(
							action,
							FAMILY_ICONS[family],
							texts.keyboard.actions[action],
							() => handlers.changeText?.(action),
							{
								keys: keys[action],
								keywords: [
									texts.viewers.tools.text.families[family],
								],
							},
						),
					),
				)
			: []),
		...(handlers.goToAnchor
			? [
					view(
						'anchors',
						'bookmark',
						texts.viewers.tools.anchors,
						handlers.goToAnchor,
						{ keywords: ['todo', 'fixme', 'note', 'nota'] },
					),
				]
			: []),
		terminal('zoom-pane', 'maximize', quick.zoomPane, handlers.zoomPane, {
			disabled: !hasTabs,
			keys: keys.zoomPane,
		}),
		terminal(
			'close-pane',
			'close',
			commands.closePane,
			handlers.closePane,
			{
				disabled: !hasTabs,
				keys: keys.closePane,
			},
		),
		terminal('rename-tab', 'edit', quick.renameTab, handlers.renameTab, {
			disabled: !hasTabs,
		}),
		view(
			'go-back',
			'arrow-left',
			quick.goBack,
			() => handlers.stepVisit(-1),
			{
				keys: keys.goBack,
			},
		),
		view(
			'go-forward',
			'arrow-right',
			quick.goForward,
			() => handlers.stepVisit(1),
			{ keys: keys.goForward },
		),
		terminal('reopen-tab', 'history', quick.reopenTab, handlers.reopenTab, {
			disabled: closedTabs === 0,
			keys: keys.reopenTab,
		}),
		terminal(
			'star-tab',
			'star',
			isStarred ? texts.tabs.unstar : texts.tabs.star,
			handlers.starTab,
			{
				disabled: !hasTabs,
				keys: keys.starTab,
				keywords: ['star', 'favorite', 'estrella', 'favorita'],
			},
		),
		view(
			'answer-next',
			'message-circle',
			quick.answerNext,
			handlers.answerNext,
			{
				keys: keys.answerNext,
				keywords: [
					'claude',
					'permission',
					'answer',
					'permiso',
					'responder',
				],
			},
		),
		...(handlers.compose
			? [
					view('compose', 'edit', quick.compose, handlers.compose, {
						keys: keys.compose,
						keywords: ['message', 'agent', 'mensaje', 'agente'],
					}),
				]
			: []),
		view(
			'prompts',
			'message-square-text',
			quick.prompts,
			handlers.prompts,
			{
				keys: keys.prompts,
				keywords: [
					'prompt',
					'message',
					'asked',
					'claude',
					'mensaje',
					'pedido',
				],
			},
		),
		view(
			'file-history',
			'file-clock',
			quick.fileHistory,
			handlers.fileHistory,
			{
				keywords: [
					'local history',
					'versions',
					'restore',
					'timeline',
					'versiones',
					'recuperar',
				],
			},
		),
		view('new-agent', 'bot', quick.newAgent, handlers.newAgent, {
			keys: keys.newAgent,
			keywords: ['harness', 'claude', 'start', 'iniciar', 'agentes'],
		}),
		view('flows', 'workflow', quick.flows, handlers.flows, {
			keywords: ['steps', 'several agents', 'etapas', 'varios agentes'],
		}),
		view('next-agent', 'bot', quick.nextAgent, handlers.nextAgent, {
			keys: keys.nextAgent,
			keywords: ['agent', 'waiting', 'agente', 'espera'],
		}),
		...(handlers.git
			? [
					remote(
						'git-sync',
						'refresh',
						quick.git.sync,
						handlers.git.sync,
						keys.gitSync,
					),
					remote(
						'git-fetch',
						'download',
						quick.git.fetch,
						handlers.git.fetch,
						keys.gitFetch,
					),
					remote(
						'git-fetch-all',
						'download',
						quick.git.fetchAll,
						handlers.git.fetchAll,
						keys.gitFetchAll,
					),
					remote(
						'git-pull',
						'arrow-down',
						quick.git.pull,
						handlers.git.pull,
						keys.gitPull,
					),
					remote(
						'git-push',
						'arrow-up',
						quick.git.push,
						handlers.git.push,
						keys.gitPush,
					),
				]
			: []),
		...(handlers.openApart
			? [
					view(
						'agent-apart',
						'git-branch',
						quick.agentApart,
						handlers.openApart,
						{ keywords: ['worktree', 'git', 'claude', 'branch'] },
					),
				]
			: []),
		view('next-tab', 'arrow-right', commands.nextTab, handlers.nextTab, {
			disabled: tabs < 2,
			keys: keys.nextTab,
		}),
		view(
			'previous-tab',
			'arrow-left',
			commands.previousTab,
			handlers.previousTab,
			{ disabled: tabs < 2, keys: keys.previousTab },
		),
		...TAB_LAYOUTS.filter((other) => other !== layout).map((other) =>
			view(`tabs-${other}`, 'panel-left', quick.tabsAt[other], () =>
				handlers.setLayout(other),
			),
		),
		view(
			'toggle-agents',
			'bot',
			commands.toggleAgents,
			handlers.toggleAgents,
			{ keys: keys.toggleAgents },
		),
		view(
			'toggle-files',
			'folder',
			quick.toggleFiles,
			handlers.toggleFiles,
			{
				keys: keys.toggleFiles,
			},
		),
		view('toggle-git', 'git-branch', quick.toggleGit, handlers.toggleGit, {
			keys: keys.toggleGit,
		}),
		view('toggle-http', 'send', quick.toggleHttp, handlers.toggleHttp, {
			keys: keys.toggleHttp,
		}),
		view('toggle-data', 'database', quick.toggleData, handlers.toggleData, {
			keys: keys.toggleData,
			keywords: ['database', 'sql', 'postgres', 'redis', 'mongo', 'iris'],
		}),
		view('zoom-in', 'plus', commands.zoomIn, handlers.zoomIn, {
			keys: keys.zoomIn,
		}),
		view('zoom-out', 'minus', commands.zoomOut, handlers.zoomOut, {
			keys: keys.zoomOut,
		}),
		view('zoom-reset', 'refresh', commands.zoomReset, handlers.zoomReset, {
			keys: keys.zoomReset,
		}),
		view('change-theme', 'palette', quick.changeTheme, () => undefined, {
			action: search.actions.show,
			keywords: ['theme', 'color', 'dark', 'light', 'colour'],
			opens: 'theme',
		}),
		...DENSITIES.map((name) =>
			view(
				`density-${name}`,
				'layers',
				quick.density[name],
				() => handlers.setDensity(name),
				{ isCurrent: name === density, keywords: ['density'] },
			),
		),
		group(quick.groupHttp)(
			'http:new',
			'send',
			quick.newRequest,
			handlers.newRequest,
			{ keywords: ['http', 'rest', 'api'] },
		),
		...(handlers.newPage
			? [
					view(
						'browser:new',
						'globe',
						quick.newPage,
						handlers.newPage,
						{
							keywords: [
								'browser',
								'navegador',
								'web',
								'url',
								'localhost',
							],
						},
					),
				]
			: []),
		view('regex:new', 'regex', quick.newRegex, handlers.newRegex, {
			keywords: ['regex', 'regexp', 'icu', '$match', 'pattern', 'patrón'],
		}),
		...(Object.keys(NOTEBOOK_LANGUAGES) as NotebookLanguage[]).map(
			(language) =>
				view(
					`notebook:${language}`,
					'notebook-pen',
					quick.newNotebook(NOTEBOOK_LANGUAGES[language].label),
					() => handlers.newNotebook(language),
					{ keywords: ['notebook', 'jupyter', 'ipynb', language] },
				),
		),
		view(
			'vscode-import',
			'download',
			texts.vscodeImport.open,
			handlers.importVscode,
			{ keywords: ['vscode', 'visual studio code'] },
		),
		task('tasks', 'clock', quick.scheduledTasks, () =>
			handlers.settings('tasks'),
		),
		task(
			'tasks:history',
			'history',
			quick.taskHistory,
			handlers.taskHistory,
		),
		...tasks.map(({ id, isRunning, name }) =>
			task(
				`task:${id}`,
				'clock',
				quick.runTask(name),
				() => handlers.runTask(id),
				{
					kind: 'task',
					name,
					...(isRunning && {
						state: {
							isLive: true,
							label: search.states.running,
							tone: 'info',
						},
					}),
				},
			),
		),
		// each view can go to the bars it is not in
		...VIEW_IDS.flatMap((id) =>
			SIDES.filter((side) => side !== sideOf(panels, id)).map((side) =>
				bar(
					`layout:${id}:${side}`,
					`panel-${side}`,
					bars.moveOf(bars.views[id], bars.bar[side]),
					() => handlers.moveView(id, side),
				),
			),
		),
		// and so can the current tab, or go back among the tabs
		...(hasTabs
			? SIDES.filter((side) => side !== dock).map((side) =>
					bar(
						`dock:${side}`,
						`panel-${side}`,
						bars.moveTab(bars.bar[side]),
						() => handlers.moveTab(side),
					),
				)
			: []),
		...(dock
			? [
					bar('dock:none', 'external-link', bars.undock, () =>
						handlers.moveTab(undefined),
					),
				]
			: []),
		...SIDES.map((side) =>
			bar(
				`bar:${side}`,
				`panel-${side}`,
				bars.toggle(bars.bar[side]),
				() => handlers.toggleBar(side),
			),
		),
		bar('layout:reset', 'refresh', bars.reset, handlers.resetLayout),
	];
};
