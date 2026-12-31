import { type SectionId } from '../settings/sections.model.ts';
import { settingsOpenAtom } from '../settings/settings-draft.store.ts';
import { atom, useAtomValue, useSetAtom } from 'jotai';
import { type ShellProfile } from '../../ipc/ipc.model.ts';
import { toggleBarAtom, toggleViewAtom } from '../../layout/layout.store.ts';
import { configAtom, updateConfigAtom } from '../../store/config.store.ts';
import { toldPanesAtom } from '../agents/agents.store.ts';
import { boardAtom } from '../board/boards.store.ts';
import { openHistoryAtom } from '../history/history.store.ts';
import { toggleComposerAtom } from '../agents/composer/composer.store.ts';
import { useNextAgent } from '../agents/next-agent.hook.ts';
import { useNextAsk } from '../claude/asks/asks.hook.ts';
import { type Scope } from '../omnisearch/omnisearch.model.ts';
import { searchAtom } from '../omnisearch/omnisearch.store.ts';
import { getSession } from '../terminal/terminal.registry.ts';
import { useFormatDocument } from '../viewers/format/format.hook.ts';
import { useContentZoom } from '../workspace/content-zoom.hook.ts';
import { type Edge } from '../workspace/pane-layout.model.ts';
import {
	goToTabAtom,
	switchTabAtom,
} from '../workspace/switcher/switcher.store.ts';
import { stepVisitAtom } from '../visits/visits.store.ts';
import { reopenTabAtom } from '../workspace/tab-reopen.store.ts';
import {
	activePaneAtom,
	closePaneAtom,
	cycleTabAtom,
	openTerminalAtom,
	splitTerminalAtom,
	starTabAtom,
	tabRailWideAtom,
	tabsLayoutAtom,
	zoomPaneAtom,
} from '../workspace/workspace.store.ts';

/** The category the settings open on; the first one when none is asked for. */
export const settingsSectionAtom = atom<SectionId | undefined>(undefined);

/** The option the settings go to in that category, by its name. */
export const settingsTargetAtom = atom<string | undefined>(undefined);

/**
 * What the app can do, whoever asks: a shortcut, the search or a button.
 *
 * @returns the actions
 */
export const useAppActions = () => {
	const openTerminal = useSetAtom(openTerminalAtom);
	const splitTerminal = useSetAtom(splitTerminalAtom);
	const closePane = useSetAtom(closePaneAtom);
	const cycleTab = useSetAtom(cycleTabAtom);
	const switchTab = useSetAtom(switchTabAtom);
	const goToTab = useSetAtom(goToTabAtom);
	const reopenTab = useSetAtom(reopenTabAtom);
	const starTab = useSetAtom(starTabAtom);
	const stepVisit = useSetAtom(stepVisitAtom);
	const toggleView = useSetAtom(toggleViewAtom);
	const toggleBar = useSetAtom(toggleBarAtom);
	const zoomPane = useSetAtom(zoomPaneAtom);
	const setSettingsSection = useSetAtom(settingsSectionAtom);
	const setSettingsOpen = useSetAtom(settingsOpenAtom);
	const setSettingsTarget = useSetAtom(settingsTargetAtom);
	const setSearch = useSetAtom(searchAtom);
	const updateConfig = useSetAtom(updateConfigAtom);
	const contentZoom = useContentZoom();
	const tabsLayout = useAtomValue(tabsLayoutAtom);
	const setRailWide = useSetAtom(tabRailWideAtom);
	const pane = useAtomValue(activePaneAtom);
	const formatDocument = useFormatDocument();
	const nextAgent = useNextAgent();
	const answerNext = useNextAsk();
	const toggleComposer = useSetAtom(toggleComposerAtom);
	const setBoard = useSetAtom(boardAtom);
	const openHistory = useSetAtom(openHistoryAtom);
	const isTold = useAtomValue(toldPanesAtom).some(
		({ id }) => id === pane?.id,
	);

	return {
		answerNext,
		// nothing when the current pane has no text that can be formatted
		formatDocument: formatDocument && (() => void formatDocument()),
		nextAgent,
		/** The window of the flows: to start, follow or make one. */
		flows: () => setBoard((board) => (board === 'flows' ? null : 'flows')),
		/** The window of the agents: to choose one, and start it. */
		newAgent: () =>
			setBoard((board) => (board === 'agents' ? null : 'agents')),
		/** The versions of the files the app keeps by itself. */
		fileHistory: () => openHistory(),
		// asked for again where it is, the window closes
		prompts: () =>
			setBoard((board) => (board === 'prompts' ? null : 'prompts')),
		// nothing when the current pane has no agent to write to
		compose:
			pane && isTold
				? () => toggleComposer({ paneId: pane.id })
				: undefined,
		closePane: () => closePane(),
		newTab: (shell?: ShellProfile) => openTerminal(shell),
		goToTab: (place: number) => goToTab(place),
		nextTab: () => cycleTab(1),
		previousTab: () => cycleTab(-1),
		switchTab: (step: number) => switchTab(step),
		reopenTab: () => void reopenTab(),
		starTab: () => starTab(),
		/** Back to what was on show before, or on again. */
		stepVisit: (by: -1 | 1) => stepVisit(by),
		toggleAgents: () => toggleView('agents'),
		toggleBottomBar: () => toggleBar('bottom'),
		toggleData: () => toggleView('data'),
		toggleFiles: () => toggleView('files'),
		toggleGit: () => toggleView('git'),
		toggleHttp: () => toggleView('http'),
		toggleRightBar: () => toggleBar('right'),
		// the zoom of a key is the one of the content; the one of the interface
		// is in the settings
		zoomIn: () => contentZoom.step(1),
		zoomOut: () => contentZoom.step(-1),
		zoomPane: () => zoomPane(),
		zoomReset: () => contentZoom.reset(),
		// nothing where there is no terminal
		scrollToEnd:
			pane?.kind === 'terminal' || pane?.kind === 'agent'
				? () => getSession(pane.id)?.toEnd()
				: undefined,
		copy: () => {
			if (pane) void getSession(pane.id)?.copy();
		},
		// asked for again where it is, the search closes
		search: (scope: Scope = 'all') =>
			setSearch((current) => (current === scope ? null : scope)),
		settings: (section?: SectionId, option?: string) => {
			if (section) setSettingsSection(section);
			setSettingsTarget(option);
			setSettingsOpen(true);
		},
		split: (shell?: ShellProfile, edge?: Edge) =>
			splitTerminal(shell, edge),
		// with the tabs at the side, the bar at the left edge is theirs: it folds
		// to its icons
		toggleLeftBar: () =>
			tabsLayout === 'side'
				? void setRailWide((isWide) => !isWide)
				: toggleBar('left'),
	};
};
