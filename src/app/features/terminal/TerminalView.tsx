import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai';
import { useEffect, useRef } from 'react';
import { Button, toast, useDialogs } from '#libs/ui-core';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configAtom, configOf } from '../../store/config.store.ts';
import {
	agentJobsAtom,
	claudePaneAtom,
	jobsOpenAtom,
	toldPanesAtom,
} from '../agents/agents.store.ts';
import { raiseAlertAtom } from '../agents/attention/attention.store.ts';
import { giveKeyToCard } from '../claude/asks/ask-keys.ts';
import { answersInTerminal } from '../claude/asks/ask.model.ts';
import {
	answeredThereAtom,
	screenToldAtom,
} from '../claude/asks/asks.store.ts';
import {
	heardBindings,
	isKeyOf,
	keyRole,
	shortcutLabel,
} from '../shortcuts/keybindings.ts';
import { DraftCorner } from '../drafts/DraftCorner.tsx';
import { type Pane } from '../workspace/tabs.model.ts';
import {
	closePaneAtom,
	shellAfterAgentAtom,
	focusPaneAtom,
	refreshCwdAtom,
	tabsLayoutAtom,
	updatePaneAtom,
} from '../workspace/workspace.store.ts';
import { zoomedTerminal } from '../workspace/zoom.model.ts';
import { awayPanesAtom } from './away.store.ts';
import { lastCommandsAtom } from './last-command.store.ts';
import { createResizePace } from './resize.pace.ts';
import { ClaudeOffers } from './ClaudeOffers.tsx';
import { tellCompletionAtom } from './complete/complete.store.ts';
import { completerOf, rememberLine } from './complete/completers.ts';
import { Completions } from './complete/Completions.tsx';
import {
	tellChoiceAtom,
	tellOffersAtom,
	tellSessionsAtom,
} from './choice.store.ts';
import { tellSurveyAtom } from './survey.store.ts';
import { OutputCorner } from './output/OutputCorner.tsx';
import { openPathAtom } from './output/output.store.ts';
import { SurveyNotice } from './SurveyNotice.tsx';
import { shellMovedAtom } from './shell-turn.store.ts';
import { giveKeyboard } from './terminal-focus.ts';
import {
	acquireSession,
	getSession,
	takeAdoption,
} from './terminal.registry.ts';
import { TerminalSession } from './terminal.session.ts';
import { readTerminalTheme } from './terminal.theme.ts';
import '@xterm/xterm/css/xterm.css';
import styles from './TerminalView.module.css';

/** How long a shell is given to change folder before the system is asked where it is. */
const CWD_DELAY = 700;

export interface TerminalViewProps {
	/** Whether it takes the keyboard. */
	isActive: boolean;
	pane: Pane;
	/** Shown outside its own tab: a press on it does not go to its tab. */
	isEmbedded?: boolean;
}

/**
 * The screen of a terminal. It shows a terminal that lives outside React: mounting
 * the view puts it on the page, unmounting takes it off, and its process goes on.
 *
 * @param props - terminal view props
 *
 * @returns terminal view
 */
export const TerminalView = ({
	isActive,
	isEmbedded = false,
	pane,
}: TerminalViewProps) => {
	const container = useRef<HTMLDivElement>(null);
	const store = useStore();
	const config = useAtomValue(
		configOf('agents', 'keybindings', 'terminal', 'window'),
	);
	const updatePane = useSetAtom(updatePaneAtom);
	const closePane = useSetAtom(closePaneAtom);
	const raiseAlert = useSetAtom(raiseAlertAtom);
	const tellClaude = useSetAtom(claudePaneAtom);
	const tellClaudeScreen = useSetAtom(screenToldAtom);
	const tellChoice = useSetAtom(tellChoiceAtom);
	const tellSessions = useSetAtom(tellSessionsAtom);
	const tellOffers = useSetAtom(tellOffersAtom);
	const tellCompletion = useSetAtom(tellCompletionAtom);
	const tellSurvey = useSetAtom(tellSurveyAtom);
	const setLastCommands = useSetAtom(lastCommandsAtom);
	const shellMoved = useSetAtom(shellMovedAtom);
	const [awayPanes, setAwayPanes] = useAtom(awayPanesAtom);
	const away = awayPanes[pane.id];
	const { pane: paneTexts, terminal: texts } = useAppTexts();
	const { linkHint, pathHint } = paneTexts;
	const focusPane = useSetAtom(focusPaneAtom);
	const refreshCwd = useSetAtom(refreshCwdAtom);
	const answeredThere = useSetAtom(answeredThereAtom);
	const look = config?.agents.look;
	const isReady = config !== null;
	// what a session reads later than its creation: the shortcuts when a key is pressed,
	// the settings and the launch when it starts. A session is made once per pane, and
	// later settings reach it through configure()
	const dialogs = useDialogs();
	const latest = useRef({
		config,
		dialogs,
		linkHint,
		look,
		pane,
		pathHint,
		texts,
	});
	const asking = useRef<ReturnType<typeof setTimeout>>(undefined);

	useEffect(() => {
		latest.current = {
			config,
			dialogs,
			linkHint,
			look,
			pane,
			pathHint,
			texts,
		};
	}, [config, dialogs, linkHint, look, pane, pathHint, texts]);

	useEffect(() => {
		const element = container.current;
		const { config, pane } = latest.current;

		if (!element || !config) return;

		const session = acquireSession(
			pane.id,
			() =>
				new TerminalSession({
					paneId: pane.id,
					adopt: takeAdoption(pane.id),
					config: zoomedTerminal(config),
					launch: pane.launch,
					theme: readTerminalTheme(),
					texts: {
						exited: latest.current.texts.exitedLine,
						notStarted: latest.current.texts.notStarted,
					},
					events: {
						onManyLines: (lines) =>
							latest.current.dialogs.confirm({
								confirmLabel:
									latest.current.texts.pasteLinesConfirm,
								message: latest.current.texts.pasteLinesMessage,
								icon: 'clipboard',
								title: latest.current.texts.pasteLines(lines),
							}),
						onAway: (away) =>
							setAwayPanes((all) => ({
								...all,
								[pane.id]: away,
							})),
						onPrompt: () => shellMoved(pane.id, 'prompt'),
						onReady: () => shellMoved(pane.id, 'started'),
						onAlert: (alert) => {
							// an agent tells its state itself, through its hooks
							if (pane.kind === 'terminal')
								raiseAlert({ paneId: pane.id, ...alert });
						},
						onClaude: (isOn) => {
							if (pane.kind === 'terminal')
								tellClaude({ paneId: pane.id, isOn });
						},
						onClaudeActivity: (state, isLeave) => {
							tellClaudeScreen({
								isLeave,
								isOpened: pane.kind === 'terminal',
								paneId: pane.id,
								state,
							});
						},
						onCut: () =>
							void toast(latest.current.texts.claudeFieldCut, {
								tone: 'warning',
							}),
						onChoice: (choice) =>
							tellChoice({ choice, paneId: pane.id }),
						onSessions: (list) =>
							tellSessions({ list, paneId: pane.id }),
						onOffers: (list) =>
							tellOffers({ list, paneId: pane.id }),
						onSurvey: (survey) =>
							tellSurvey({ paneId: pane.id, survey }),
						onCommandEnd: (command) =>
							setLastCommands((last) => ({
								...last,
								[pane.id]: command,
							})),
						onCwd: (cwd) =>
							updatePane({ paneId: pane.id, change: { cwd } }),
						// a line sent may be a change of folder: the system is asked
						// once the shell has had the time to move
						onEnter: () => {
							clearTimeout(asking.current);
							asking.current = setTimeout(() => {
								void refreshCwd(pane.id);
								shellMoved(pane.id, 'sent');
							}, CWD_DELAY);
						},
						onExit: (code) => {
							// told first: closing asks before cutting short what runs
							updatePane({
								paneId: pane.id,
								change: { exitCode: code },
							});
							// a clean exit closes its pane, as a terminal does; a failure
							// stays to be read
							if (code === 0) {
								// an agent that ended leaves its tab to a shell, unless
								// the settings say that it closes with it
								const isLeft =
									pane.kind === 'agent' &&
									store.set(shellAfterAgentAtom, pane.id);

								if (!isLeft) closePane(pane.id);
							}
							else if (pane.kind === 'terminal' && code !== null)
								raiseAlert({ paneId: pane.id, kind: 'error' });
						},
						onKeys: (data) => {
							completerOf(pane.id)?.typed(data);
							if (answersInTerminal(data)) answeredThere(pane.id);
						},
						onLine: (line, turn) =>
							completerOf(pane.id, () => ({
								command: pane.launch.command,
								config: () =>
									store.get(configAtom)?.terminal.completion,
								isOpenKey: (event) =>
									isKeyOf(
										store.get(configAtom)?.keybindings ?? {},
										'complete',
										event,
									),
								tell: (completion) =>
									tellCompletion({ completion, paneId: pane.id }),
							})).follow(line, turn),
						onRan: (line) => rememberLine(pane.id, line),
						// a shell names its tab; an agent keeps the name of its harness
						onTitle: (title) => {
							if (pane.kind === 'terminal')
								updatePane({
									paneId: pane.id,
									change: { title },
								});
						},
					},
					isAgent: pane.kind === 'agent',
					isClear:
						pane.kind === 'agent' &&
						latest.current.look?.clearGround,
					linkHint: (uri, isOnClick) =>
						latest.current.linkHint(uri, isOnClick),
					paths: {
						hint: (link) => latest.current.pathHint(link),
						open: (link, isBeside) =>
							store.set(openPathAtom, { isBeside, link }),
					},
					jobs: {
						hint: () =>
							store.get(agentJobsAtom)[pane.agent?.id ?? pane.id]
								?.length
								? latest.current.texts.jobsHint
								: undefined,
						open: () =>
							store.set(jobsOpenAtom, pane.agent?.id ?? pane.id),
					},
					takesKey: (event) =>
						giveKeyToCard(pane.id, event) ||
						Boolean(completerOf(pane.id)?.key(event)),
					shortcut: (event) => {
						// the session outlives this view: what the settings say is asked
						// for with each key
						const now = store.get(configAtom);

						return keyRole(
							heardBindings(
								now?.keybindings ?? {},
								store.get(tabsLayoutAtom) === 'top',
							),
							event,
							store
								.get(toldPanesAtom)
								.some(({ id }) => id === pane.id),
							now?.terminal.recentKey,
						);
					},
				}),
		);
		const pace = createResizePace(() => session.resize());
		const observer = new ResizeObserver(pace.change);

		session.mount(element);
		observer.observe(element);

		return () => {
			observer.disconnect();
			pace.cancel();
			session.unmount(element);
		};
	}, [
		pane.id,
		isReady,
		closePane,
		updatePane,
		refreshCwd,
		raiseAlert,
		setAwayPanes,
		setLastCommands,
		shellMoved,
		tellClaude,
		tellClaudeScreen,
		tellChoice,
		tellSessions,
		tellOffers,
		tellCompletion,
		tellSurvey,
	]);

	// where the shell starts is asked too, and again when its pane is come back to
	useEffect(() => {
		if (!isActive || !isReady) return;

		const timer = setTimeout(() => void refreshCwd(pane.id), CWD_DELAY);

		return () => clearTimeout(timer);
	}, [isActive, isReady, pane.id, refreshCwd]);

	useEffect(() => {
		// there is no terminal to give it to until the settings are read
		if (!isActive || !isReady) return;

		return giveKeyboard(pane.id);
	}, [isActive, isReady, pane.id]);

	return (
		<div className={styles.frame}>
			<div
				className={styles.terminal}
				data-active={isActive || undefined}
				data-pane={pane.id}
				onPointerDown={() => !isEmbedded && focusPane(pane.id)}
				ref={container}
			/>
			<DraftCorner
				id={pane.agent?.id ?? pane.id}
				isAgent={pane.agent !== undefined}
				paneId={pane.id}
			/>
			<OutputCorner paneId={pane.id} />
			<SurveyNotice paneId={pane.id} />
			{isActive && <ClaudeOffers paneId={pane.id} />}
			{isActive && <Completions paneId={pane.id} />}
			{away?.isAway && (
				<div
					className={styles.toEnd}
					data-news={away.hasNews || undefined}
					// the keyboard stays with the terminal
					onPointerDown={(event) => event.preventDefault()}
				>
					<Button
						className={styles.toEndButton}
						icon='arrow-down'
						iconOnly
						onClick={() => getSession(pane.id)?.toEnd()}
						title={[
							away.hasNews ? texts.toEndNews : texts.toEnd,
							shortcutLabel(config?.keybindings.scrollToEnd),
						]
							.filter(Boolean)
							.join(' · ')}
						variant='outlined'
					>
						{away.hasNews ? texts.toEndNews : texts.toEnd}
					</Button>
				</div>
			)}
		</div>
	);
};
