import { Badge, useLocale } from '#libs/ui-core';
import { atom, useAtomValue, useSetAtom } from 'jotai';
import { type MouseEvent, useEffect, useMemo, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { AskRow } from '../../claude/asks/AskCard.tsx';
import { useGoToAsk } from '../../claude/asks/asks.hook.ts';
import { asksAtom } from '../../claude/asks/asks.store.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { showMenu } from '../../menus/menu.model.ts';
import { elapsed } from '../../notifications/notifications.model.ts';
import { useGoToPane } from '../../workspace/go-to-pane.hook.ts';
import { folderName } from '../../workspace/tabs.model.ts';
import { closePaneAtom } from '../../workspace/workspace.store.ts';
import { useAgentLook } from '../agent-look.hook.ts';
import { type AgentStatus } from '../agents.model.ts';
import { AgentChanges } from '../AgentChanges.tsx';
import { agentDetailAtom } from '../agents.store.ts';
import { AgentAvatar } from '../avatar/AgentAvatar.tsx';
import { nameInTitle } from '../bar/claude-screen.model.ts';
import { firstLine, type OpenAgent } from './open-agents.model.ts';
import styles from './OpenAgents.module.css';
import { tabConfigAtom } from '../../tab-config/tab-config.store.ts';

/** How often the time an agent has been at something is told again, in milliseconds. */
const TICK = 10_000;

/** How long an agent has been at what it does: `3 min`. It draws itself alone. */
const Lapse = ({ since }: { since: number }) => {
	const { locale } = useLocale();
	const [now, setNow] = useState(() => Date.now());

	useEffect(() => {
		const timer = setInterval(() => {
			if (!document.hidden) setNow(Date.now());
		}, TICK);

		return () => clearInterval(timer);
	}, []);

	const [amount, unit] = elapsed(since, Math.max(now, since));

	return (
		<time dateTime={new Date(since).toISOString()}>
			{new Intl.NumberFormat(locale, {
				style: 'unit',
				unit,
				unitDisplay: unit === 'day' ? 'long' : 'short',
			}).format(-amount)}
		</time>
	);
};

const TONES = {
	ended: 'neutral',
	error: 'danger',
	idle: 'success',
	running: 'info',
	starting: 'info',
	waiting: 'warning',
	working: 'info',
} as const;

/** What an agent is mostly at. */
const USUAL: ReadonlySet<AgentStatus> = new Set(['idle', 'waiting', 'working']);

export interface AgentCardProps {
	agent: OpenAgent;
	/** Told in a line, under its harness: with no card and nothing to answer. */
	isRow?: boolean;
	/** Whether its state is written on it: where nothing over it says it. */
	showsState?: boolean;
	/** Called before going to it: what it is shown in may be over it. */
	onGo?: () => void;
}

/**
 * An agent that is open: its avatar in the mood of what it does, what it is at and since
 * when, what it asks with its answers, and what is changed in its folder. A press goes to
 * its terminal.
 *
 * @param props - agent card props
 *
 * @returns agent card
 */
export const AgentCard = ({
	agent: { harness, id, pane, since, status },
	isRow = false,
	onGo,
	showsState = false,
}: AgentCardProps) => {
	const texts = useAppTexts();
	const look = useAgentLook(pane, true);
	const detail = useAtomValue(
		useMemo(() => atom((get) => get(agentDetailAtom)[id]), [id]),
	);
	const asks = useAtomValue(asksAtom).filter(
		({ paneId }) => paneId === pane.id,
	);
	const goToPane = useGoToPane();
	const goToAsk = useGoToAsk();
	const closePane = useSetAtom(closePaneAtom);
	const configure = useSetAtom(tabConfigAtom);

	if (!look) return null;

	const state = texts.agents.status[status];
	const isWaiting = status === 'waiting';
	const doing =
		look.gesture && status === 'working'
			? texts.avatars.doing[look.gesture]
			: isWaiting || status === 'idle'
				? firstLine(detail)
				: '';
	// the usual ones are told by its avatar and by the group it is in
	const line = doing || (showsState || USUAL.has(status) ? '' : state);
	const folder = pane.cwd ?? pane.launch.cwd;
	const place = harness?.name ?? (folder ? folderName(folder) : '');
	const openMenu = (event: MouseEvent) =>
		showMenu(
			event,
			[
				{
					id: 'configure',
					disabled: !harness,
					icon: MENU_ICONS.configure,
					label: texts.agents.configure,
					onSelect: () => harness && configure({ harnessId: harness.id }),
				},
				{ type: 'separator' },
				{
					id: 'close',
					icon: MENU_ICONS.close,
					label: texts.pane.close,
					tone: 'danger',
					onSelect: () => closePane(pane.id),
				},
			],
			{ label: pane.title },
		);

	return (
		<li
			className={isRow ? styles.row : styles.card}
			data-agent-card={pane.id}
			data-status={status}
		>
			<button
				className={styles.go}
				onClick={() => {
					onGo?.();
					goToPane(pane.id);
				}}
				onContextMenu={openMenu}
				type='button'
			>
				<AgentAvatar
					figure={look.figure}
					gesture={look.gesture}
					mood={look.status}
					size={isRow ? 20 : 32}
				/>
				<span className={styles.text}>
					<span className={styles.name}>
						{nameInTitle(pane.title) || pane.title}
					</span>
					<span className={styles.facts}>
						{!isRow && place !== pane.title && place && (
							<span className={styles.place}>{place}</span>
						)}
						{isRow && <span>{doing || state}</span>}
						{since !== undefined && <Lapse since={since} />}
					</span>
				</span>
				{showsState && <Badge tone={TONES[status]}>{state}</Badge>}
				{!isRow && asks.length === 0 && line && (
					<span className={styles.doing}>{line}</span>
				)}
			</button>
			{!isRow &&
				asks.map((ask) => (
					<AskRow
						ask={ask}
						key={ask.id}
						onOpen={() => {
							onGo?.();
							goToAsk(ask);
						}}
					/>
				))}
			{!isRow && <AgentChanges onGo={onGo} pane={pane} status={status} />}
		</li>
	);
};
