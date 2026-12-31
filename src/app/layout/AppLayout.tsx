import { paceSmooth } from '../motion/pace.ts';
import { useBrowserPages } from '../features/browser/browser.hook.ts';
import { useAppTexts } from '../i18n/texts.hook.ts';
import {
	Alert,
	ContextMenuHost,
	putReducedTransparency,
	toast,
	useTheme,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useRef } from 'react';
import { Outlet } from 'react-router';
import { takeFormerOrdersAtom } from '../features/tool-order/tool-order.hook.ts';
import {
	agentPanelAtom,
	agentPanelChangedAtom,
	agentSessionAtom,
	missedModeAtom,
	agentStateAtom,
	loadCatalogAtom,
	loadHarnessesAtom,
} from '../features/agents/agents.store.ts';
import { useAgentAttention } from '../features/agents/attention/attention.hook.ts';
import { askMarginOf } from '../features/claude/asks/ask-margin.model.ts';
import { askTextSize } from '../features/claude/asks/ask-text.model.ts';
import { useFollowExports } from '../features/data/export/follow-exports.hook.ts';
import { useAsks } from '../features/claude/asks/asks.hook.ts';
import { useDrive } from '../features/claude/drive/drive.hook.ts';
import { useClaudeEditor } from '../features/claude/editor/editor.hook.ts';
import { useFlowEngine } from '../features/flows/flow-engine.hook.ts';
import { FlowTerminals } from '../features/flows/FlowTerminals.tsx';
import { useCommitMessages } from '../features/git/commit-ask.hook.ts';
import { useGitFollow } from '../features/git/git-follow.hook.ts';
import { useSeenNotices } from '../features/notifications/seen-notices.hook.ts';
import { useTaskNotices } from '../features/notifications/task-notices.hook.ts';
import { answeredAtom } from '../features/drafts/drafts.store.ts';
import { saidPromptAtom } from '../features/prompts/prompts.store.ts';
import { TabSwitcher } from '../features/workspace/switcher/TabSwitcher.tsx';
import { Shortcuts } from '../features/shortcuts/Shortcuts.tsx';
import { useVisits } from '../features/visits/visits-follow.hook.ts';
import { loadRest, onDemand } from '../features/system/on-demand.tsx';
import { SystemRequests } from '../features/system/SystemRequests.tsx';
import { Mentions } from '../features/suggest/Mentions.tsx';
import { tellSuggest } from '../features/suggest/suggest-now.ts';
import { useAppThemes } from '../features/themes/themes.hook.ts';
import { useEditorLook } from '../features/viewers/code/editor-look.hook.ts';
import { agentUsageAtom } from '../features/usage/usage.store.ts';
import { SaveConflictPrompt } from '../features/viewers/SaveConflictPrompt.tsx';
import { UnsavedPrompt } from '../features/viewers/UnsavedPrompt.tsx';
import { readSmoothScroll } from '../features/terminal/glide.ts';
import { watchStops } from '../features/system/trouble.ts';
import {
	backdropCover,
	isContentBackdrop,
	readMenuTransparency,
} from '../features/window/backdrop.model.ts';
import { readPadding } from '../features/window/padding.model.ts';
import { ClosePrompt } from '../features/workspace/ClosePrompt.tsx';
import { DockOverlay } from '../features/workspace/DockOverlay.tsx';
import {
	adoptTabAtom,
	hoverTabAtom,
	refreshWindowsAtom,
	startWindowAtom,
} from '../features/workspace/tab-transfer.store.ts';
import { useTypeThrough } from '../features/workspace/type-through.hook.ts';
import { zoomedSize } from '../features/workspace/zoom.model.ts';
import {
	hasTabsAtom,
	keepSessionAtom,
	sessionReadyAtom,
	tabsLayoutAtom,
	workspaceAtom,
} from '../features/workspace/workspace.store.ts';
import { ipc } from '../ipc/ipc.ts';
import {
	configAtom,
	adoptConfigAtom,
	configOf,
	configInfoAtom,
	loadConfigAtom,
	updateConfigAtom,
} from '../store/config.store.ts';
import { useDockFollow } from './dock-follow.hook.ts';
import { IconRail } from './icon-rail/IconRail.tsx';
import { offerRailAtom } from './icon-rail/rail-offer.store.ts';
import { RailOffer } from './icon-rail/RailOffer.tsx';
import { SideBar } from './side-bar/SideBar.tsx';
import { keepRestoredBarsAtom } from './layout.store.ts';
import { StatusBar } from './status-bar/StatusBar.tsx';
import { TabsColumn } from './tabs-column/TabsColumn.tsx';
import { TitleBar } from './title-bar/TitleBar.tsx';
import styles from './AppLayout.module.css';

const Dialogs = onDemand(async () => (await import('./Dialogs.tsx')).Dialogs);

/** How long after the tabs change they are written for the next run. */
const SESSION_DELAY = 600;

/**
 * Keeps the tabs for the next run, a moment after they change. On its own, so that
 * following the tabs draws nothing.
 *
 * @returns nothing to show
 */
const SessionKeeper = () => {
	const workspace = useAtomValue(workspaceAtom);
	const keepSession = useSetAtom(keepSessionAtom);

	useEffect(() => {
		const timer = setTimeout(keepSession, SESSION_DELAY);

		return () => clearTimeout(timer);
	}, [workspace, keepSession]);

	return null;
};

/**
 * The window of the app: its title bar, the page of the route between
 * the two side bars, and the status bar. It reads the settings when it
 * starts, opens the first terminal and shows the window once there is something to
 * see in it.
 *
 * @returns app layout
 */
/** The room at the sides of what Claude asks, by what the settings call it. */
export const AppLayout = () => {
	const config = useAtomValue(configOf('agents', 'suggest', 'window'));
	const info = useAtomValue(configInfoAtom);
	const loadConfig = useSetAtom(loadConfigAtom);
	const takeFormerOrders = useSetAtom(takeFormerOrdersAtom);
	const startWindow = useSetAtom(startWindowAtom);
	const adoptTab = useSetAtom(adoptTabAtom);
	const hoverTab = useSetAtom(hoverTabAtom);
	const refreshWindows = useSetAtom(refreshWindowsAtom);
	const setConfig = useSetAtom(adoptConfigAtom);
	const updateConfig = useSetAtom(updateConfigAtom);
	const { reducedTransparency } = useTheme();
	const isSessionReady = useAtomValue(sessionReadyAtom);
	// only whether there are tabs: what happens in them does not draw the whole app again
	const hasTabs = useAtomValue(hasTabsAtom);
	const loadCatalog = useSetAtom(loadCatalogAtom);
	const loadHarnesses = useSetAtom(loadHarnessesAtom);
	const setAgentState = useSetAtom(agentStateAtom);
	const setAgentSession = useSetAtom(agentSessionAtom);
	const {
		agentBar: barTexts,
		agents: agentTexts,
		suggest: suggestTexts,
	} = useAppTexts();
	const missedMode = useAtomValue(missedModeAtom);

	useEffect(() => {
		if (!missedMode) return;

		const { asked, mode } = missedMode;

		toast(
			agentTexts.modeMissed(
				barTexts.modes[asked] ?? asked,
				barTexts.modes[mode] ?? mode,
			),
		);
		// each is told once, not again when the language changes
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [missedMode]);

	const saidPrompt = useSetAtom(saidPromptAtom);
	const answered = useSetAtom(answeredAtom);
	const setAgentUsage = useSetAtom(agentUsageAtom);

	useAppThemes();
	useEditorLook();
	useAgentAttention();
	useAsks();
	useFollowExports();
	useDrive();
	useClaudeEditor();
	useTaskNotices();
	useSeenNotices();
	useFlowEngine();
	useCommitMessages();
	useGitFollow();
	useDockFollow();
	useVisits();
	useTypeThrough();
	useBrowserPages();

	const setAgentPanel = useSetAtom(agentPanelAtom);
	const setAgentPanelChanged = useSetAtom(agentPanelChangedAtom);
	const isReady = config !== null;
	const tabsLayout = useAtomValue(tabsLayoutAtom);
	const offerRail = useSetAtom(offerRailAtom);
	const zoom = config?.window.zoom;
	const interfaceFont = config?.window.fontFamily;
	// without a GPU process of its own the web view pays for every blur: no glass then
	const isMemorySaver = Boolean(config?.window.sharedGpuProcess);
	const isGlassOff =
		config?.window.transparency === 'reduced' || isMemorySaver;
	// what the kit was last told, to tell a change of the settings from one of its switch
	const toldGlassOff = useRef<boolean | null>(null);

	useEffect(() => {
		void loadConfig().then(() => takeFormerOrders());
	}, [loadConfig, takeFormerOrders]);

	// the material the window was made of when the app started: the page lets it
	// through, whatever the settings say now
	const backdrop = info?.backdrop;

	useEffect(() => {
		const root = document.documentElement;

		if (!backdrop || backdrop === 'none') {
			delete root.dataset.backdrop;

			return;
		}

		root.dataset.backdrop = backdrop;

		// the material is the system's, and it would wear the theme of the system:
		// it is told the one of the app, now and whenever it changes
		const tell = () =>
			void ipc().window.setTheme(
				root.dataset.theme === 'dark' ? 'dark' : 'light',
			);
		const watcher = new MutationObserver(tell);

		tell();
		watcher.observe(root, {
			attributeFilter: ['data-theme'],
			attributes: true,
		});

		return () => watcher.disconnect();
	}, [backdrop]);

	// how much of it shows, and whether what is worked on shows it too: both are of
	// the settings as they are now, not of the start
	const cover = backdropCover(config?.window.backdropTransparency);
	const isContent = isContentBackdrop(
		backdrop,
		config?.window.backdropContent ?? false,
	);

	const padding = readPadding(config?.window.contentPadding);

	const style = config?.window.style === 'raised' ? 'raised' : 'flat';

	useEffect(() => {
		document.documentElement.dataset.style = style;
	}, [style]);

	const menuIcons = config?.window.menuIcons ?? 'always';

	useEffect(() => {
		document.documentElement.dataset.menuIcons = menuIcons;
	}, [menuIcons]);

	const suggest = config?.suggest;

	useEffect(() => {
		tellSuggest(suggest, suggestTexts);
	}, [suggest, suggestTexts]);

	const avatarMotion = config?.agents.avatarMotion ?? 'steady';

	useEffect(() => {
		document.documentElement.dataset.avatarMotion = avatarMotion;
		paceSmooth(avatarMotion === 'steady' ? 'steady' : 'screen');
	}, [avatarMotion]);

	const menuTransparency = readMenuTransparency(
		config?.window.menuTransparency,
	);

	// where glass must not be, the token of the kit is solid whatever this says
	useEffect(() => {
		document.documentElement.style.setProperty(
			'--ui-menu-opacity',
			`${100 - menuTransparency}%`,
		);
		document.documentElement.style.setProperty(
			'--ui-menu-clear',
			String(menuTransparency / 100),
		);
	}, [menuTransparency]);

	// a plan or a question reads at the size of the terminal it is over
	const terminalSize = useAtomValue(configOf('terminal'))?.terminal.fontSize;
	const askText = askTextSize(
		zoomedSize(
			terminalSize ?? Number.NaN,
			config?.window.contentZoom ?? 1,
		),
	);

	useEffect(() => {
		document.documentElement.style.setProperty(
			'--app-ask-font-size',
			`${askText}px`,
		);
	}, [askText]);

	useEffect(() => {
		document.documentElement.style.setProperty(
			'--app-content-padding',
			`${padding}px`,
		);
	}, [padding]);

	useEffect(() => {
		const root = document.documentElement;

		root.style.setProperty('--app-backdrop-bars', `${cover.bars}%`);
		root.style.setProperty('--app-backdrop-content', `${cover.content}%`);
		root.style.setProperty('--app-backdrop-toasts', `${cover.toasts}%`);

		if (isContent) root.dataset.backdropContent = '';
		else delete root.dataset.backdropContent;
	}, [cover.bars, cover.content, cover.toasts, isContent]);

	const scrollbars =
		config?.window.scrollbars === 'always' ? 'always' : 'auto';

	// read by the styles of the kit: the bars fade while nobody is on what they scroll
	useEffect(() => {
		document.documentElement.dataset.scrollbars = scrollbars;
	}, [scrollbars]);

	// the terminals read it from the page at each turn of the wheel
	const smoothScroll = readSmoothScroll(config?.window.smoothScroll);

	useEffect(() => {
		document.documentElement.dataset.smoothScroll = smoothScroll;
	}, [smoothScroll]);

	const askMargin = askMarginOf(
		config?.agents.cardsPadding,
		config?.agents.cardsMargin,
	);

	// read by the cards of what Claude asks: the room at their sides
	useEffect(() => {
		document.documentElement.style.setProperty(
			'--app-ask-margin',
			askMargin,
		);
	}, [askMargin]);

	// the harnesses and the tools are read once the settings say where to look, and
	// what agents say they are doing is kept for the panel
	useEffect(() => {
		if (!isReady) return;

		void loadCatalog();

		const listening = [
			ipc().onAgentState(setAgentState),
			ipc().onAgentSession(setAgentSession),
			ipc().onAgentUsage(setAgentUsage),
			ipc().prompts.onSaid(saidPrompt),
			ipc().onAgentAnswer(answered),
			ipc().onAgentPanel(setAgentPanel),
			ipc().onAgentPanelChanged(setAgentPanelChanged),
		];

		return () => {
			for (const stop of listening) void (async () => (await stop)())();
		};
	}, [
		isReady,
		loadCatalog,
		setAgentState,
		setAgentSession,
		saidPrompt,
		answered,
		setAgentUsage,
		setAgentPanel,
		setAgentPanelChanged,
	]);

	// the window opens on a terminal, and is shown once it has its settings: it never
	// flashes an empty frame
	useEffect(() => {
		if (!isReady) return;

		void (async () => {
			// before the window shows: nobody sees the tabs move
			if (ipc().window.label === 'main') await offerRail();
			await startWindow();
			await ipc().window.show();
			await loadRest();
		})();
	}, [isReady, offerRail, startWindow]);

	// why it stood still or went black, when it does, is kept
	useEffect(() => watchStops(), []);

	// what the other windows say: a tab handed over, the settings changed there, a
	// tab dragged over this one, a window opened or closed
	useEffect(() => {
		const listening = [
			ipc().onTabAdopt((tab) => adoptTab(tab)),
			ipc().onConfigChanged((next) => {
				setConfig(next);
				// where the harnesses are, or what they are called, may be what changed
				void loadHarnesses();
			}),
			ipc().onTabHover(hoverTab),
			ipc().window.onChanged(() => void refreshWindows()),
		];

		void refreshWindows();

		return () => {
			for (const stop of listening) void (async () => (await stop)())();
		};
	}, [adoptTab, hoverTab, loadHarnesses, setConfig, refreshWindows]);

	// a window a tab was taken out to has nothing to stay for without tabs
	const keepRestoredBars = useSetAtom(keepRestoredBarsAtom);

	useEffect(() => {
		if (isSessionReady) keepRestoredBars();
	}, [isSessionReady, keepRestoredBars]);

	// one that was opened empty (a new window) stays until it had some
	const hadTabs = useRef(false);

	useEffect(() => {
		if (hasTabs) hadTabs.current = true;
		else if (
			isSessionReady &&
			hadTabs.current &&
			ipc().window.label !== 'main'
		)
			void ipc().window.close();
	}, [isSessionReady, hasTabs]);

	useEffect(() => {
		if (zoom !== undefined) void ipc().window.setZoom(zoom);
	}, [zoom]);

	// the font of the interface is its own setting: terminals have theirs
	useEffect(() => {
		const { style } = document.documentElement;

		if (interfaceFont)
			style.setProperty(
				'--ui-font-body',
				`"${interfaceFont}", system-ui, sans-serif`,
			);
		else style.removeProperty('--ui-font-body');
	}, [interfaceFont]);

	// the glass is the kit's to turn off (`data-material`), and its switch is in Settings ›
	// Accessibility; what Vektora keeps is in its own settings. Each is told of the other:
	// the settings first, as they are read or changed, then the switch of the kit. With
	// the memory saver on there is no glass to turn on, so that switch goes back.
	useEffect(() => {
		if (!isReady) return;

		if (toldGlassOff.current !== isGlassOff) {
			toldGlassOff.current = isGlassOff;
			putReducedTransparency(isGlassOff);
		} else if (reducedTransparency !== isGlassOff) {
			if (isMemorySaver) putReducedTransparency(true);
			else
				void updateConfig((current) => ({
					...current,
					window: {
						...current.window,
						transparency: reducedTransparency ? 'reduced' : 'full',
					},
				}));
		}
	}, [
		isReady,
		isGlassOff,
		isMemorySaver,
		reducedTransparency,
		updateConfig,
	]);

	// the menu of the web view (reload, inspect) is not the app's: only a field keeps
	// its own, for its text
	useEffect(() => {
		const handleMenu = (event: MouseEvent) => {
			const target = event.target as Element | null;

			if (!target?.closest('input, textarea, [contenteditable="true"]'))
				event.preventDefault();
		};

		document.addEventListener('contextmenu', handleMenu);

		return () => document.removeEventListener('contextmenu', handleMenu);
	}, []);

	return (
		<div
			className={styles.app}
			data-surface={
				config?.window.surface === 'frame' ? 'frame' : 'islands'
			}
			data-tabs={tabsLayout}
		>
			<TitleBar />
			{info?.error && (
				<Alert className={styles.notice} tone='warning'>
					{info.error}
				</Alert>
			)}
			<div className={styles.body}>
				<IconRail />
				<TabsColumn />
				<div className={styles.shell} data-area='shell'>
					<SideBar side='left' />
					<div className={styles.center} data-area='center'>
						<main className={styles.main}>
							<Outlet />
						</main>
						<SideBar side='bottom' />
					</div>
					<SideBar side='right' />
				</div>
				<RailOffer />
			</div>
			<StatusBar />
			<SessionKeeper />
			<UnsavedPrompt />
			<SaveConflictPrompt />
			<ClosePrompt />
			<Mentions />
			<SystemRequests />
			<DockOverlay />
			<FlowTerminals />
			<Shortcuts />
			<TabSwitcher />
			<ContextMenuHost />
			<Dialogs />
		</div>
	);
};
