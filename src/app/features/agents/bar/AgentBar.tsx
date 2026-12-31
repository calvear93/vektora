import {
	Button,
	DropdownMenu,
	DropdownMenuGroup,
	DropdownMenuSeparator,
	toast,
	Tooltip,
	useDialogs,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom, useStore } from 'jotai';
import {
	useCallback,
	useEffect,
	useEffectEvent,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type AgentShortcut } from '../../../ipc/ipc.model.ts';
import { configOf, updateConfigAtom } from '../../../store/config.store.ts';
import { boardAtom } from '../../board/boards.store.ts';
import { isAskedAtom } from '../../claude/asks/asks.store.ts';
import { SharedDocument } from '../../claude/editor/SharedDocument.tsx';
import { DraftsNotice } from '../../drafts/DraftsNotice.tsx';
import { DriveLog } from '../../claude/drive/DriveLog.tsx';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { MenuEntry, MenuSwitch } from '../../menus/menu.model.ts';
import { shortcutLabel } from '../../shortcuts/keybindings.ts';
import { getSession } from '../../terminal/terminal.registry.ts';
import { folderName, type Pane } from '../../workspace/tabs.model.ts';
import { startOfFolder } from '../../workspace/folder-start.model.ts';
import { placeOf } from '../../tab-config/tab-config.model.ts';
import {
	keepStartAtom,
	keepsTabAtom,
	pickSessionAtom,
	queueSessionAtom,
	sessionQueueAtom,
	type SessionPick,
	tabConfigAtom,
	type TabConfigPart,
} from '../../tab-config/tab-config.store.ts';
import { sessionUsageAtom } from '../../usage/usage.store.ts';
import { useSessionWords } from '../../usage/session-told.hook.ts';
import {
	closePaneAtom,
	workspaceAtom,
} from '../../workspace/workspace.store.ts';
import { harnessOfPane } from '../agent-look.hook.ts';
import { agentStatus, CLAUDE } from '../agents.model.ts';
import {
	agentActivityAtom,
	agentPanelsAtom,
	agentSessionChangedAtom,
	agentSessionsAtom,
	agentStateAtom,
	closePanelAtom,
	harnessesAtom,
	pickFastAtom,
	restingAgentsAtom,
} from '../agents.store.ts';
import {
	composersAtom,
	toggleComposerAtom,
} from '../composer/composer.store.ts';
import { JobsButton } from '../jobs/JobsButton.tsx';
import {
	changed,
	liveControls,
	liveLine,
	modelOf,
	toTake,
} from './agent-bar.model.ts';
import { AccountMark } from '../../claude/accounts/AccountMark.tsx';
import { choiceOn, isModelChoice } from '../../terminal/claude-choice.model.ts';
import {
	changeSession,
	leaveWritten,
	reachMode,
	typeKeys,
	typeLine,
} from './agent-send.ts';
import {
	effortOn,
	isResting,
	modelOn,
	modeOn,
	nameInTitle,
	runsWith,
} from './claude-screen.model.ts';
import { type SaidOnScreen } from './claude-screen.model.ts';
import { EffortMark, ModelMark, ModeMark } from './SessionMark.tsx';
import { SessionChip, type SessionPart } from './SessionChip.tsx';
import { Shortcuts } from './Shortcuts.tsx';
import { roomFor } from './shortcuts.model.ts';
import styles from './AgentBar.module.css';

/** What ends a conversation: it is asked first. */
const CLEARS = '/clear';

/** What ends the session, as the person would write it. */
const EXIT = '/exit';

/** How long after a model is chosen Claude may ask whether to go to it. */
const ASKS_FIRST = 5000;

/** How often the screen of the agent is looked at, in milliseconds. */
const LOOK_INTERVAL = 1000;

/**
 * The words each agent last said its model and its effort with, on its screen. Kept out of
 * the bar: it is drawn again when its tab comes back, and the same words are still there.
 */
const taken = {
	effort: new Map<string, string>(),
	model: new Map<string, string>(),
};

/** What the screen of an agent says that was not taken yet: said once, it is not again. */
const takeSeen = (
	what: keyof typeof taken,
	id: string,
	known: string | undefined,
	seen: SaidOnScreen | undefined,
) => {
	const value = toTake(known, seen, taken[what].get(id));

	if (seen?.said) taken[what].set(id, seen.said);
	else if (!seen) taken[what].delete(id);

	return value;
};

/** The modes that can be chosen, from the one that asks the most. */
const MODES = ['manual', 'plan', 'acceptEdits', 'auto'] as const;

/** The keys that stop what Claude is doing. */
const ESCAPE = '\u001B';

/** A model as it is written in a sentence. */
const nameOf = (model = '') => model.charAt(0).toUpperCase() + model.slice(1);

/** How long after an agent is free what waited for it is typed, in milliseconds. */
const QUEUED_DELAY = 300;

/** Nothing waits to be told. */
const NOTHING: SessionPick = {};

export interface AgentBarProps {
	pane: Pane;
}

/**
 * The bar under the terminal of an agent whose tool can be told things while it is
 * open: its model, how hard it thinks and its mode of permissions in one button, the
 * shortcuts of its harness, and what else its tool takes behind the last one. It shows what the tool itself tells of its session, and types what
 * changes it in the terminal, only while the agent waits for the person: what is
 * typed to an agent that works or asks something would answer it. A terminal where the
 * person opened Claude has it too: with no hooks, its screen tells what it is at.
 *
 * @param props - the pane of the agent
 *
 * @returns agent bar; nothing for a pane with no such agent
 */
export const AgentBar = ({ pane }: AgentBarProps) => {
	const {
		agentBar: texts,
		composer: composerTexts,
		prompts: promptTexts,
		shortcuts: shortcutTexts,
		tabConfig: configTexts,
	} = useAppTexts();
	const words = useSessionWords();
	const setBoard = useSetAtom(boardAtom);
	const isComposing = useAtomValue(composersAtom).has(pane.id);
	const toggleComposer = useSetAtom(toggleComposerAtom);
	const dialogs = useDialogs();
	const config = useAtomValue(configOf('agents', 'keybindings', 'providers'));
	const activity = useAtomValue(agentActivityAtom);
	const sessions = useAtomValue(agentSessionsAtom);
	const setSession = useSetAtom(agentSessionChangedAtom);
	const updateConfig = useSetAtom(updateConfigAtom);
	const setState = useSetAtom(agentStateAtom);
	const isAsked = useAtomValue(isAskedAtom);
	const closePane = useSetAtom(closePaneAtom);
	const panel = useAtomValue(agentPanelsAtom)[pane.agent?.id ?? ''];
	const closePanel = useSetAtom(closePanelAtom);
	const panelTexts = useAppTexts().panel;
	const composerKeys = shortcutLabel(config?.keybindings.compose);
	const composerHint = composerKeys
		? `${composerTexts.open} (${composerKeys})`
		: composerTexts.open;
	const promptKeys = shortcutLabel(config?.keybindings.prompts);
	const promptsHint = promptKeys
		? `${promptTexts.title} (${promptKeys})`
		: promptTexts.title;
	const { agent } = pane;
	const id = agent?.id ?? pane.id;
	const told = useAtomValue(sessionUsageAtom)[id];
	const store = useStore();
	const openConfig = useSetAtom(tabConfigAtom);
	const pickSession = useSetAtom(pickSessionAtom);
	const keepStart = useSetAtom(keepStartAtom);
	const keepsItself = useAtomValue(keepsTabAtom);
	const harnesses = useAtomValue(harnessesAtom);
	// a Claude opened by hand has the shortcuts of the harness its folder is of
	const harness = harnessOfPane(harnesses, pane);
	const [room, setRoom] = useState(0);
	const watchWidth = useCallback((bar: HTMLElement | null) => {
		if (!bar) return undefined;

		const observer = new ResizeObserver(() =>
			setRoom(roomFor(bar.clientWidth)),
		);

		observer.observe(bar);

		return () => observer.disconnect();
	}, []);
	const [rests, setRests] = useState(false);
	// an agent says itself what it is at; of a plain terminal, only its screen does
	// one that only waits for its subagents takes a prompt too
	const waitsForWorkers = useAtomValue(restingAgentsAtom).has(id);
	const isFree = agent
		? waitsForWorkers || agentStatus(pane, activity) === 'idle'
		: rests;
	const isFast = useAtomValue(agentSessionsAtom)[id]?.fast ?? false;
	const pickFast = useSetAtom(pickFastAtom);
	const takesNow = useRef(isFree);

	useEffect(() => {
		takesNow.current = isFree;
	}, [isFree]);

	const profile = config?.providers.find(
		(known) => known.id === (agent?.providerId ?? CLAUDE),
	);
	const controls = liveControls(profile);

	/** The model it had when another one was chosen here, for a while. */
	const leaving = useRef<string>(undefined);

	// what its hooks do not tell is looked for on its screen, while it is on show
	const look = useEffectEvent((wasResting: boolean) => {
		const session = getSession(pane.id);

		if (!session || document.visibilityState !== 'visible') return false;

		const { rows, title } = session.screen();

		// it asks first whether to go: until it does, it is the one it was
		if (leaving.current !== undefined) {
			const asked = choiceOn(rows);

			if (asked && isModelChoice(asked)) {
				setSession(
					changed(sessions[id], id, { model: leaving.current }),
				);
				leaving.current = undefined;

				return false;
			}
		}

		const isReady = isResting(title, rows);
		const mode = isReady ? modeOn(rows) : undefined;
		const known = sessions[id];
		const starts = known?.model ? undefined : runsWith(rows);
		// what it went to in the middle of a turn, or was told to without one
		const model = takeSeen('model', id, known?.model, modelOn(rows));
		const seenEffort = effortOn(rows);
		const effort = takeSeen('effort', id, known?.effort, seenEffort);

		if (starts || model || effort || (mode && mode !== known?.mode))
			setSession(
				changed(known, id, {
					...starts,
					...(model && { model }),
					...(effort && {
						effort,
						isEffortPicked:
							Boolean(seenEffort?.said) || known?.isEffortPicked,
					}),
					...(mode && { mode }),
				}),
			);
		// twice in a row: its title may rest for a moment between two things it does
		if (!agent) setRests(isReady);
		// what it asks is drawn a moment after it is known: until then it looks at rest
		else if (isReady && wasResting && !isFree && !isAsked(pane.id))
			setState({ id, state: 'idle' });

		return isReady;
	});

	useEffect(() => {
		let wasResting = false;
		const timer = setInterval(() => {
			wasResting = look(wasResting);
		}, LOOK_INTERVAL);

		return () => clearInterval(timer);
	}, []);

	// what was chosen while it worked: typed once it is free, so that it answers nothing
	const queued = useAtomValue(sessionQueueAtom)[id] ?? NOTHING;
	const queue = useSetAtom(queueSessionAtom);
	const change = (what: 'effort' | 'model', chosen: string) => {
		if (!profile) return;

		const line =
			what === 'model'
				? liveLine(profile.liveModel, '{model}', chosen)
				: liveLine(profile.liveEffort, '{effort}', chosen);

		// written with its value, Claude would keep it for every session it starts
		if (line === `/${what} ${chosen}`)
			void changeSession(pane.id, {
				kind: what,
				line,
				value: chosen,
			}).then((done) => {
				if (done !== 'here')
					toast(
						done === 'all' ? texts.changedAll : texts.notChanged,
						{
							tone: 'warning',
						},
					);
			});
		else if (line) typeLine(pane.id, line);
		if (what === 'model') {
			leaving.current = sessions[id]?.model || sessions[id]?.savedModel;
			setTimeout(() => {
				leaving.current = undefined;
			}, ASKS_FIRST);
		}

		setSession(
			changed(sessions[id], id, {
				[what]: chosen,
				...(what === 'effort' && { isEffortPicked: true }),
			}),
		);
	};
	const goTo = async (mode: string) => {
		if (!profile) return;

		const reached = await reachMode(pane.id, profile.liveModeKeys, mode);

		setSession(changed(sessions[id], id, { mode: reached ?? '' }));
		if (reached && reached !== mode)
			toast(texts.modeMissing(texts.modes[mode] ?? mode), {
				tone: 'warning',
			});
	};
	const applyQueued = useEffectEvent(() => {
		for (const what of ['model', 'effort'] as const) {
			const chosen = queued[what];

			if (chosen !== undefined) change(what, chosen);
		}
		if (queued.mode !== undefined) void goTo(queued.mode);

		queue({ id, pick: undefined });
	});
	const hasQueued = Object.values(queued).some((one) => one !== undefined);

	useEffect(() => {
		if (!isFree || !hasQueued) return undefined;

		// a moment after it rests: its screen is ready to take a line
		const timer = setTimeout(applyQueued, QUEUED_DELAY);

		return () => clearTimeout(timer);
	}, [isFree, hasQueued]);

	if (!profile || !controls || pane.exitCode !== undefined) return null;

	const session = sessions[id];
	// until it says which one it has, the one it is known to start with
	const runs = session?.model || session?.savedModel;
	const model = modelOf(controls.models, runs);
	const effort = controls.efforts.find((known) => known === session?.effort);
	const place = placeOf(pane, harnesses);
	const folder = place?.path;
	const start = startOfFolder(config?.agents.starts ?? {}, folder);
	/** What it runs with now, as its folder would keep it. */
	const now = {
		effort: effort ?? start.effort,
		model: model ?? start.model,
	};
	const isDefault = now.effort === start.effort && now.model === start.model;
	const isHarness = place?.harness !== undefined;
	const setDefault = async () => {
		if (!place) return;

		await keepStart({ change: now, path: place.path });
		toast(configTexts.done(place.harness?.name ?? folderName(place.path)), {
			tone: 'success',
		});
	};
	const configure = (part?: TabConfigPart) =>
		openConfig({
			paneId: pane.id,
			part,
			tabId: store
				.get(workspaceAtom)
				.tabs.find(({ panes }) =>
					panes.some((one) => one.id === pane.id),
				)?.id,
		});

	const send = (line: string | undefined) => {
		if (line) typeLine(pane.id, line);
	};

	const act = async (action: string) => {
		if (
			action === CLEARS &&
			!(await dialogs.confirm({
				confirmLabel: texts.clear,
				message: texts.clearMessage,
				icon: 'eraser',
				title: texts.clearTitle(nameInTitle(pane.title)),
				tone: 'danger',
			}))
		)
			return;

		send(action);
	};

	/** What a shortcut does: it is left written, sent, or sent once the person says so. */
	const press = async (shortcut: AgentShortcut) => {
		const { asksFirst, isDraft, label, text } = shortcut;

		if (isDraft) return leaveWritten(pane.id, text);
		if (!asksFirst) return act(text);

		if (
			!(await dialogs.confirm({
				confirmLabel: shortcutTexts.send,
				message: shortcutTexts.askMessage(
					text,
					nameInTitle(pane.title),
				),
				icon: 'send',
				title: shortcutTexts.askTitle(label),
			}))
		)
			return undefined;

		// it may have begun something, or asked something, while the person was asked
		return takesNow.current
			? send(text)
			: void toast(shortcutTexts.notNow, { tone: 'warning' });
	};

	/** Ends the session: Claude itself does when it is free, or else after asking. */
	const end = async () => {
		if (isFree) return send(EXIT);

		if (
			await dialogs.confirm({
				confirmLabel: texts.end,
				message: texts.endMessage,
				icon: 'power',
				title: texts.endTitle(nameInTitle(pane.title)),
				tone: 'danger',
			})
		) {
			if (agent) return closePane(pane.id, true);

			// the terminal is of the person: only what runs in it ends
			typeKeys(pane.id, ESCAPE);
			send(EXIT);
		}
	};

	/**
	 * Changes the model or how hard it thinks. An agent that is free is told at once.
	 * One that works is not typed to: the change waits for it to end, or, for a model
	 * and if the person says so, what it does is stopped first.
	 */
	const choose = async (what: 'effort' | 'model', chosen: string) => {
		/** It is of this agent, and of the next ones here when the settings say so. */
		const note = () => {
			pickSession({ id, pick: { [what]: chosen } });
			if (keepsItself && folder)
				void keepStart({ change: { [what]: chosen }, path: folder });
		};

		if (isFree) {
			note();

			return change(what, chosen);
		}
		if (what === 'effort') {
			note();
			queue({ id, pick: { effort: chosen } });

			return toast(texts.queued(texts.efforts[chosen] ?? chosen));
		}

		const when = await dialogs.choose({
			message: texts.busyModelMessage,
			title: texts.busyModelTitle(nameOf(chosen)),
			tone: 'warning',
			options: [
				{
					label: texts.changeNow,
					tone: 'danger' as const,
					value: 'now' as const,
				},
				{ label: texts.changeLater, value: 'later' as const },
			],
		});

		if (when) note();
		if (when === 'later') queue({ id, pick: { model: chosen } });
		if (when === 'now') {
			// what it does is stopped, as the person would: then it takes the line
			typeKeys(pane.id, ESCAPE);
			change('model', chosen);
		}
	};

	const parts: SessionPart[] = [
		...(controls.hasModel
			? [
					{
						id: 'model' as const,
						draw: (value: string) => <ModelMark model={value} />,
						label: texts.model,
						onChoose: (chosen: string) =>
							void choose('model', chosen),
						options: controls.models.map((value) => ({
							hint: texts.modelHints[value],
							label: nameOf(value),
							value,
						})),
						text:
							queued.model === undefined
								? nameOf(model ?? runs)
								: texts.willBe(nameOf(queued.model)),
						title:
							queued.model === undefined
								? texts.modelHint(profile.label)
								: texts.queuedHint,
						value: model,
					},
				]
			: []),
		...(controls.hasEffort
			? [
					{
						id: 'effort' as const,
						draw: (value: string) => (
							<EffortMark
								effort={value}
								efforts={controls.efforts}
							/>
						),
						label: texts.effort,
						onChoose: (chosen: string) =>
							void choose('effort', chosen),
						options: controls.efforts.map((value) => ({
							label: texts.efforts[value] ?? value,
							value,
						})),
						text:
							queued.effort === undefined
								? (texts.efforts[
										effort ?? session?.effort ?? ''
									] ??
									session?.effort ??
									'')
								: texts.willBe(
										texts.efforts[queued.effort] ??
											queued.effort,
									),
						title:
							queued.effort === undefined
								? texts.effortHint(profile.label)
								: texts.queuedHint,
						value: effort,
					},
				]
			: []),
		...(controls.hasMode
			? [
					{
						id: 'mode' as const,
						draw: (value: string) => <ModeMark mode={value} />,
						isDisabled: !isFree,
						label: texts.modeTitle,
						onChoose: (mode: string) => {
							pickSession({ id, pick: { mode } });
							void goTo(mode);
						},
						options: MODES.map((value) => ({
							hint: texts.modeHints[value],
							label: texts.modes[value] ?? value,
							value,
						})),
						text: session?.mode
							? (texts.modes[session.mode] ?? session.mode)
							: '',
						title: isFree ? texts.modeHint : texts.busy,
						value:
							session?.mode === 'default'
								? 'manual'
								: session?.mode,
					},
				]
			: []),
	];

	return (
		<footer
			aria-label={texts.title(profile.label)}
			className={styles.bar}
			data-agent-bar={id}
			data-free={isFree || undefined}
			ref={watchWidth}
		>
			<div className={styles.island}>
				<AccountMark id={pane.launch.accountId} isNamed />
				<SessionChip
					footer={
						folder && (
							<>
								<p>
									{keepsItself
										? configTexts.barKeeps(isHarness)
										: configTexts.barHere(isHarness)}
								</p>
								{!keepsItself && (
									<Button
										disabled={isDefault}
										onClick={() => void setDefault()}
										size='sm'
										variant='ghost'
									>
										{configTexts.setDefault}
									</Button>
								)}
								<Button
									icon='settings'
									iconOnly
									onClick={() => configure()}
									size='sm'
									variant='ghost'
								>
									{configTexts.open(isHarness)}
								</Button>
							</>
						)
					}
					label={texts.session}
					parts={parts}
				/>
				{harness && (
					<>
						<span aria-hidden className={styles.line} />
						<Shortcuts
							harness={harness}
							isFree={isFree}
							onUse={(shortcut) => void press(shortcut)}
							room={room}
						/>
					</>
				)}
				<span aria-hidden className={styles.line} />
				<SharedDocument paneId={pane.id} />
				<DriveLog paneId={pane.id} />
				<JobsButton id={id} isFree={isFree} paneId={pane.id} />
				<DraftsNotice id={id} />
				<Tooltip content={composerHint}>
					<Button
						aria-pressed={isComposing}
						className={styles.tool}
						icon='edit'
						iconOnly
						onClick={() => toggleComposer({ paneId: pane.id })}
						size='sm'
						variant='ghost'
					>
						{composerTexts.open}
					</Button>
				</Tooltip>
				<Tooltip content={promptsHint}>
					<Button
						className={styles.tool}
						icon='message-square-text'
						iconOnly
						onClick={() => setBoard('prompts')}
						size='sm'
						variant='ghost'
					>
						{promptTexts.title}
					</Button>
				</Tooltip>
				<Tooltip content={texts.endHint}>
					<Button
						className={styles.tool}
						icon='power'
						iconOnly
						onClick={() => void end()}
						size='sm'
						variant='ghost'
					>
						{texts.end}
					</Button>
				</Tooltip>
				<DropdownMenu
					align='end'
					className={styles.tool}
					icon='more'
					label={texts.more}
					variant='ghost'
				>
					<DropdownMenuGroup
						label={
							told?.cost
								? `${texts.actions} · ${words.costOf(told.cost)}`
								: texts.actions
						}
					>
						{told?.pullRequest && (
							<MenuEntry
								icon={MENU_ICONS.openMerge}
								onSelect={() => words.open(told.pullRequest!)}
							>
								{words.pullRequestOf(told.pullRequest)}
							</MenuEntry>
						)}
						{controls.actions.map((action) => (
							<MenuEntry
								disabled={!isFree}
								icon={
									action === CLEARS
										? MENU_ICONS.clear
										: MENU_ICONS.send
								}
								key={action}
								onSelect={() => void act(action)}
							>
								{texts.actionOf[action] ?? action}
							</MenuEntry>
						))}
						{controls.hasFast && (
							<MenuSwitch
								checked={isFast}
								disabled={!isFree}
								icon={MENU_ICONS.fast}
								onCheckedChange={(next) => {
									pickFast({ id, fast: next });
									send(
										liveLine(
											profile.liveFast,
											'{fast}',
											next ? 'on' : 'off',
										),
									);
								}}
							>
								{texts.fast}
							</MenuSwitch>
						)}
					</DropdownMenuGroup>
					<DropdownMenuSeparator />
					<MenuSwitch
						checked={config?.agents.pinPrompt ?? false}
						icon={MENU_ICONS.pin}
						onCheckedChange={(pinPrompt) =>
							void updateConfig((current) => ({
								...current,
								agents: { ...current.agents, pinPrompt },
							}))
						}
					>
						{promptTexts.pin}
					</MenuSwitch>
					{panel?.isClosed && (
						<MenuEntry
							icon='panel-right'
							onSelect={() => closePanel(pane.agent!.id, false)}
						>
							{panelTexts.show}
						</MenuEntry>
					)}
					{harness && (
						<MenuEntry
							icon={MENU_ICONS.configure}
							onSelect={() => configure('shortcuts')}
						>
							{shortcutTexts.all}
						</MenuEntry>
					)}
					{folder && (
						<MenuEntry
							icon={MENU_ICONS.configure}
							onSelect={() => configure()}
						>
							{configTexts.open(isHarness)}
						</MenuEntry>
					)}
				</DropdownMenu>
			</div>
		</footer>
	);
};
