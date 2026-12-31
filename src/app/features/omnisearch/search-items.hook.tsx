import {
	toast,
	useDialogs,
	useTexts as useKitTexts,
	useLocale,
	useTheme,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { nameOf } from '../files/files.model.ts';
import { gitViewAtom } from '../git/git.store.ts';
import { useWorktrees } from '../git/worktree.hook.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Harness, type HarnessCommand } from '../../ipc/ipc.model.ts';
import {
	layoutAtom,
	moveViewAtom,
	placeInBarAtom,
	toggleBarAtom,
	undockTabAtom,
	resetLayoutAtom,
} from '../../layout/layout.store.ts';
import { configOf, updateConfigAtom } from '../../store/config.store.ts';
import { commandPrompt } from '../agents/agents.model.ts';
import {
	activeProviderAtom,
	agentActivityAtom,
	agentOpeningAtom,
	orderedHarnessesAtom,
	pinnedHarnessesAtom,
	startAgentAtom,
} from '../agents/agents.store.ts';
import { attentionAtom } from '../agents/attention/attention.store.ts';
import { HarnessMark } from '../agents/HarnessMark.tsx';
import { flowRunsAtom, flowsAtom, openFlowAtom } from '../flows/flows.store.ts';
import { type Place } from '../home/places.model.ts';
import { openPlaceAtom } from '../home/place-open.store.ts';
import { forgetPlaceAtom, recentPlacesAtom } from '../home/places.store.ts';
import { httpFilesAtom, loadHttpFilesAtom } from '../http/http-files.store.ts';
import { ProfileIcon } from '../profile-icon/ProfileIcon.tsx';
import { useProjectTasks } from '../project-tasks/project-tasks.hook.tsx';
import { loadSecretsAtom, secretsAtom } from '../secrets/secrets.store.ts';
import { useSettingsSections } from '../settings/sections.hook.tsx';
import {
	browserAvailableAtom,
	openPageAtom,
} from '../browser/browser.store.ts';
import { openRegexAtom } from '../regex/regex.store.ts';
import { useGitCommands } from '../git/git-commands.hook.ts';
import { useAppActions } from '../shortcuts/actions.hook.ts';
import { shortcutLabel } from '../shortcuts/keybindings.ts';
import { runsAtom } from '../tasks/schedule.store.ts';
import { runsOpenAtom, runTaskAtom } from '../tasks/tasks.store.ts';
import {
	changeThemeAtom,
	chosenThemesAtom,
	OLED,
	themesAtom,
	triedThemeAtom,
} from '../themes/themes.store.ts';
import {
	secretAskAtom,
	variablesAskAtom,
} from '../variables/variables.store.ts';
import { editorInUse } from '../viewers/code/editor-in-use.ts';
import { newDraftAtom } from '../viewers/documents.store.ts';
import { NEW_REQUEST } from '../viewers/http/environments.model.ts';
import {
	newNotebook,
	writeNotebook,
} from '../viewers/notebook/notebook.model.ts';
import { useGoToPane } from '../workspace/go-to-pane.hook.ts';
import { tabHistoryAtom } from '../workspace/tab-history.store.ts';
import { folderKey } from '../workspace/folder-look.model.ts';
import { activePane, canSplit, folderName } from '../workspace/tabs.model.ts';
import {
	defaultShellAtom,
	openDocumentAtom,
	popPaneAtom,
	renamingAtom,
	sendPaneAtom,
	shellsAtom,
	tabsLayoutAtom,
	workspaceAtom,
} from '../workspace/workspace.store.ts';
import { type SearchItem } from './omnisearch.model.ts';
import { PaneMark } from './PaneMark.tsx';
import { agentItems } from './sources/agents.source.ts';
import { vscodeImportAtom } from '../vscode-import/vscode-import.store.ts';
import { commandItems } from './sources/commands.source.ts';
import { httpItems } from './sources/http.source.ts';
import { openItems } from './sources/open.source.ts';
import { projectTaskItems } from './sources/project-tasks.source.ts';
import { recentItems } from './sources/recent.source.ts';
import { settingItems } from './sources/settings.source.ts';
import { themeItems } from './sources/themes.source.ts';

/**
 * What a search finds at once, with nothing to read: what is open, the agents that
 * can be started, the commands of the app and the settings.
 *
 * @returns the results, and what each does
 */
export const useSearchItems = (): SearchItem[] => {
	const texts = useAppTexts();
	const kit = useKitTexts().settings;
	const actions = useAppActions();
	const git = useGitCommands();
	const { open: openApart } = useWorktrees();
	const projectTasks = useProjectTasks();
	const repository = useAtomValue(gitViewAtom)?.status?.root;
	const dialogs = useDialogs();
	const goToPane = useGoToPane();
	const workspace = useAtomValue(workspaceAtom);
	const closedTabs = useAtomValue(tabHistoryAtom).length;
	const shells = useAtomValue(shellsAtom);
	const defaultShell = useAtomValue(defaultShellAtom);
	const harnesses = useAtomValue(orderedHarnessesAtom) ?? [];
	const pinned = useAtomValue(pinnedHarnessesAtom);
	const provider = useAtomValue(activeProviderAtom);
	const activity = useAtomValue(agentActivityAtom);
	const attention = useAtomValue(attentionAtom);
	const layout = useAtomValue(tabsLayoutAtom);
	const panels = useAtomValue(layoutAtom);
	const moveView = useSetAtom(moveViewAtom);
	const placeInBar = useSetAtom(placeInBarAtom);
	const undockTab = useSetAtom(undockTabAtom);
	const toggleBar = useSetAtom(toggleBarAtom);
	const resetLayout = useSetAtom(resetLayoutAtom);
	const config = useAtomValue(
		configOf('folderLooks', 'http', 'keybindings', 'tasks'),
	);
	const sections = useSettingsSections();
	const sendPane = useSetAtom(sendPaneAtom);
	const popPane = useSetAtom(popPaneAtom);
	const opening = useAtomValue(agentOpeningAtom);
	const start = useSetAtom(startAgentAtom);
	const setRenaming = useSetAtom(renamingAtom);
	const updateConfig = useSetAtom(updateConfigAtom);
	const newDraft = useSetAtom(newDraftAtom);
	const openRegex = useSetAtom(openRegexAtom);
	const openPage = useSetAtom(openPageAtom);
	const hasPages = useAtomValue(browserAvailableAtom);
	const runTask = useSetAtom(runTaskAtom);
	const openRuns = useSetAtom(runsOpenAtom);
	const openImport = useSetAtom(vscodeImportAtom);
	const runs = useAtomValue(runsAtom);
	const flows = useAtomValue(flowsAtom);
	const flowRuns = useAtomValue(flowRunsAtom);
	const openFlow = useSetAtom(openFlowAtom);
	const httpFiles = useAtomValue(httpFilesAtom);
	const loadHttpFiles = useSetAtom(loadHttpFilesAtom);
	const secrets = useAtomValue(secretsAtom);
	const loadSecrets = useSetAtom(loadSecretsAtom);
	const openDocument = useSetAtom(openDocumentAtom);
	const askVariables = useSetAtom(variablesAskAtom);
	const askSecret = useSetAtom(secretAskAtom);
	const themes = useAtomValue(themesAtom);
	const chosenThemes = useAtomValue(chosenThemesAtom);
	const changeTheme = useSetAtom(changeThemeAtom);
	const tryTheme = useSetAtom(triedThemeAtom);
	const { density, pureBlack, resolvedTheme, setDensity } = useTheme();
	const tasks = config?.tasks ?? [];
	const keys = Object.fromEntries(
		Object.entries(config?.keybindings ?? {}).map(([action, bound]) => [
			action,
			shortcutLabel(bound),
		]),
	);
	const places = useAtomValue(recentPlacesAtom);
	const forgetPlace = useSetAtom(forgetPlaceAtom);
	const openPlace = useSetAtom(openPlaceAtom);
	const panes = workspace.tabs.flatMap((tab) => tab.panes);
	// asked as the search opens: it takes the keyboard from the editor, not its place
	const [editor] = useState(() => editorInUse(activePane(workspace)?.id));

	// read as the search opens: what is on show is asked for now
	useEffect(() => {
		void loadHttpFiles();
		void loadSecrets();
	}, [loadHttpFiles, loadSecrets]);

	const startAgent = async (harness: Harness, command?: HarnessCommand) => {
		if (!command) return void start({ harness });

		// a command that takes arguments asks for them first
		const args = command.argumentHint
			? await dialogs.prompt({
					label: command.argumentHint,
					title: `/${command.name}`,
				})
			: '';

		if (args !== undefined)
			void start({ harness, prompt: commandPrompt(command, args) });
	};

	const openRecent = async (place: Place) => {
		if (await openPlace(place)) return;

		toast(texts.search.recentGone(folderName(place.path)), {
			action: {
				label: texts.search.forgetRecent,
				onSelect: () => forgetPlace(place.path),
			},
			tone: 'warning',
		});
	};

	return [
		...recentItems(
			{
				harnesses,
				hasClaude: provider !== undefined,
				looks: config?.folderLooks ?? [],
				places,
				texts,
				draw: (harness) => <HarnessMark harness={harness} />,
				open: new Set(
					panes.flatMap(({ cwd, exitCode, kind, launch }) => {
						const folder = cwd ?? launch.cwd;

						return folder &&
							exitCode === undefined &&
							(kind === 'agent' || kind === 'terminal')
							? [folderKey(folder)]
							: [];
					}),
				),
			},
			{ forget: forgetPlace, open: (place) => void openRecent(place) },
		),
		...openItems(
			{
				activity,
				attention,
				canStart: provider !== undefined || opening === 'terminal',
				harnesses,
				texts,
				workspace,
				draw: (pane) => <PaneMark pane={pane} />,
			},
			{ goToPane, startAgent: (harness) => void startAgent(harness) },
		),
		...agentItems(
			{
				providerId: provider?.id,
				flows,
				harnesses,
				opening,
				pinned,
				texts,
				open: new Set(
					panes.flatMap(({ agent, exitCode }) =>
						agent && exitCode === undefined
							? [agent.harnessId]
							: [],
					),
				),
				running: new Set(
					Object.values(flowRuns)
						.filter(({ status }) => status === 'running')
						.map(({ flowId }) => flowId),
				),
				draw: (harness) => <HarnessMark harness={harness} />,
			},
			{
				openAs: (harness, way) => void start({ harness, opening: way }),
				openFlow: (flow) => openFlow(flow),
				startAgent: (harness, command) =>
					void startAgent(harness, command),
			},
		),
		...commandItems(
			{
				defaultShellId: defaultShell?.id,
				canSplit: canSplit(workspace),
				closedTabs,
				density,
				keys,
				layout,
				dock: workspace.tabs.find(
					({ id }) => id === workspace.activeTabId,
				)?.dock,
				isStarred: workspace.tabs.find(
					({ id }) => id === workspace.activeTabId,
				)?.isStarred,
				panels,
				shells,
				tabs: workspace.tabs.length,
				texts,
				panes:
					workspace.tabs.find(
						({ id }) => id === workspace.activeTabId,
					)?.panes.length ?? 0,
				tasks: tasks.map(({ id, name }) => ({
					id,
					name,
					isRunning: Boolean(
						runs?.some(
							(run) =>
								run.taskId === id && run.status === 'running',
						),
					),
				})),
				drawShell: (shell) => <ProfileIcon profile={shell} size={20} />,
			},
			{
				...actions,
				git,
				...(repository && {
					openApart: () =>
						void openApart({
							folder: repository,
							name: nameOf(repository),
						}),
				}),
				setDensity,
				movePane: (edge) => sendPane(edge),
				moveTab: (side) => {
					const item = workspace.activeTabId;

					if (item && side) void placeInBar({ item, side });
					else if (item) undockTab(item);
				},
				moveView: (view, side) => void moveView({ side, view }),
				toggleBar,
				popPane: () => popPane(),
				resetLayout: () => void resetLayout(),
				splitDown: () => actions.split(undefined, 'bottom'),
				importVscode: () => openImport(true),
				...(editor && {
					...(editor.offer && {
						goToAnchor: () => editor.offer?.('anchors'),
					}),
					...(editor.canEdit() && {
						changeText: (action) => editor.change(action),
						...(editor.offer && {
							surround: () => editor.offer?.('surround'),
						}),
						...(editor.isJson() && {
							sortKeys: () => editor.sortKeys(),
						}),
					}),
				}),
				taskHistory: () => openRuns(true),
				newNotebook: (language) =>
					newDraft({
						extension: 'ipynb',
						name: 'notebook',
						text: writeNotebook(newNotebook(language)),
					}),
				...(hasPages && {
					newPage: () => void openPage(undefined, texts.browser.page),
				}),
				newRegex: () => openRegex({ title: texts.regex.title }),
				newRequest: () =>
					newDraft({
						extension: 'http',
						name: 'request',
						text: NEW_REQUEST,
					}),
				renameTab: () => {
					if (workspace.activeTabId)
						setRenaming(workspace.activeTabId);
				},
				runTask: async (taskId) => {
					const task = tasks.find(({ id }) => id === taskId);
					// a run spends tokens: it is asked for twice
					const isSure =
						task &&
						(await dialogs.confirm({
							confirmLabel: texts.tasks.runNow,
							message: texts.tasks.runMessage,
							icon: 'play',
							title: texts.tasks.runTitle(task.name),
						}));

					if (!isSure) return;

					await runTask(taskId);
					openRuns(true);
				},
				setLayout: (tabs) =>
					void updateConfig((current) => ({
						...current,
						window: { ...current.window, tabs },
					})),
			},
		),
		...projectTaskItems(
			projectTasks.project,
			texts,
			projectTasks.lineOf,
			(task) => void projectTasks.run(task),
		),
		...themeItems(
			{
				texts,
				themes,
				current: {
					id:
						chosenThemes[resolvedTheme] ||
						(pureBlack && resolvedTheme === 'dark' ? OLED : ''),
					type: resolvedTheme,
				},
			},
			{ tryOn: tryTheme, change: (choice) => void changeTheme(choice) },
		),
		...httpItems(
			{
				files: httpFiles ?? [],
				http: config?.http,
				secrets: secrets ?? [],
				texts,
			},
			{
				openRequest: (path, line) => openDocument({ line, path }),
				openSecret: (secret) => askSecret({ isNew: false, secret }),
				openVariables: (environment) => askVariables({ environment }),
			},
		),
		...settingItems(sections, texts, kit, keys.settings, actions.settings),
	];
};

/**
 * The language results write their dates in.
 *
 * @returns its locale
 */
export const useSearchLocale = () => useLocale().locale;

/**
 * The pane that has the keyboard.
 *
 * @returns the pane, if any
 */
export const useCurrentPane = () => activePane(useAtomValue(workspaceAtom));
