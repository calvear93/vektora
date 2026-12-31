import { PinnedPrompt } from '../prompts/PinnedPrompt.tsx';
import { Badge, Button, Icon, Splitter, Tooltip } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import {
	type CSSProperties,
	type PointerEvent,
	type ReactNode,
	useRef,
} from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Side } from '../../layout/layout.model.ts';
import { configOf } from '../../store/config.store.ts';
import { useAgentLook } from '../agents/agent-look.hook.ts';
import { AgentPanelView } from '../agents/AgentPanelView.tsx';
import {
	agentPanelsAtom,
	claudePanesAtom,
	closePanelAtom,
} from '../agents/agents.store.ts';
import { AgentAvatar } from '../agents/avatar/AgentAvatar.tsx';
import { AgentBar } from '../agents/bar/AgentBar.tsx';
import { Composer } from '../agents/composer/Composer.tsx';
import { ApiPane } from '../api/client/ApiPane.tsx';
import { SpareShell } from './SpareShell.tsx';
import { PaneAsks } from '../claude/asks/Asks.tsx';
import { FileIcon } from '../file-icon/FileIcon.tsx';
import { showMenu } from '../menus/menu.model.ts';
import { shortcutLabel } from '../shortcuts/keybindings.ts';
import { onDemand } from '../system/on-demand.tsx';
import { TerminalView } from '../terminal/TerminalView.tsx';
import { useContentZoom } from './content-zoom.hook.ts';
import { usePaneDrag } from './pane-drag.hook.ts';
import { type PaneLayout } from './pane-layout.model.ts';
import { usePaneMenu } from './pane-menu.hook.ts';
import { PaneCloser } from './pane-close/PaneClose.tsx';
import { PaneBoundary } from './PaneBoundary.tsx';
import { PaneIcon } from './PaneIcon.tsx';
import { layoutOf, type Pane, type Tab } from './tabs.model.ts';
import { contentScale } from './zoom.model.ts';
import {
	closePaneAtom,
	focusPaneAtom,
	restartPaneAtom,
	focusTabAtom,
	workspaceAtom,
	zoomPaneAtom,
} from './workspace.store.ts';
import styles from './WorkspaceView.module.css';

// what a terminal does not need is read when it is opened
const FlowView = onDemand(
	async () => (await import('../flows/FlowView.tsx')).FlowView,
);
const HistoryView = onDemand(
	async () => (await import('../git/HistoryView.tsx')).HistoryView,
);
const DiffPane = onDemand(
	async () => (await import('../git/review/DiffPane.tsx')).DiffPane,
);
const MergePane = onDemand(
	async () => (await import('../git/merge/MergePane.tsx')).MergePane,
);
const ProposalPane = onDemand(
	async () =>
		(await import('../claude/editor/ProposalPane.tsx')).ProposalPane,
);
const QueryPane = onDemand(
	async () => (await import('../data/query/QueryPane.tsx')).QueryPane,
);
const BrowserPane = onDemand(
	async () => (await import('../browser/BrowserPane.tsx')).BrowserPane,
);
const RegexPane = onDemand(
	async () => (await import('../regex/RegexPane.tsx')).RegexPane,
);
const DocumentPane = onDemand(
	async () => (await import('../viewers/DocumentPane.tsx')).DocumentPane,
);

interface PaneFrameProps {
	/** Whether it has the keyboard. */
	isActive: boolean;
	pane: Pane;
	tab: Tab;
}

/**
 * A pane of a tab: its terminal and, beside another pane, a bar with its name and
 * what closes it or makes it fill the tab. The avatar of its agent sits on a corner
 * of it.
 *
 * @param props - pane frame props
 *
 * @returns pane frame
 */
const PaneFrame = ({ isActive, pane, tab }: PaneFrameProps) => {
	const texts = useAppTexts();
	const config = useAtomValue(configOf('agents', 'keybindings'));
	const closePane = useSetAtom(closePaneAtom);
	const focusPane = useSetAtom(focusPaneAtom);
	const restartPane = useSetAtom(restartPaneAtom);
	const zoomPane = useSetAtom(zoomPaneAtom);
	const paneMenu = usePaneMenu();
	const drag = usePaneDrag(pane);
	const look = useAgentLook(pane);
	const keys = config?.keybindings ?? {};
	const isSplit = tab.panes.length > 1;
	const isZoomed = tab.zoomedPaneId === pane.id;
	const withKeys = (label: string, shortcut: string | undefined) => {
		const text = shortcutLabel(shortcut);

		return text ? `${label} (${text})` : label;
	};
	const hasClaude = useAtomValue(claudePanesAtom).has(pane.id);
	const avatar = useRef<HTMLSpanElement>(null);
	// it lets the pointer through, to the text under it: where the pointer is says
	// whether it is in the way
	const stepAside = (event?: PointerEvent) => {
		const box = avatar.current?.getBoundingClientRect();
		const isOver =
			event &&
			box &&
			event.clientX >= box.left &&
			event.clientX <= box.right &&
			event.clientY >= box.top &&
			event.clientY <= box.bottom;

		avatar.current?.toggleAttribute('data-aside', Boolean(isOver));
	};
	const hasAvatar = look && config?.agents.avatarInTerminal !== false;

	// a split has a bar over each pane, with its own button; a terminal is closed by its tab
	const isClosedByTab =
		isSplit || pane.kind === 'agent' || pane.kind === 'terminal';
	const content = (
		<PaneBoundary>
			{pane.kind === 'document' ? (
				<DocumentPane pane={pane} />
			) : pane.kind === 'flow' ? (
				<FlowView pane={pane} />
			) : pane.kind === 'diff' ? (
				<DiffPane dir={pane.launch.cwd ?? ''} />
			) : pane.kind === 'proposal' ? (
				<ProposalPane paneId={pane.id} />
			) : pane.kind === 'merge' ? (
				<MergePane dir={pane.launch.cwd ?? ''} />
			) : pane.kind === 'http' ? (
				<ApiPane pane={pane} />
			) : pane.kind === 'query' ? (
				<QueryPane pane={pane} />
			) : pane.kind === 'browser' ? (
				<BrowserPane isActive={isActive} pane={pane} />
			) : pane.kind === 'regex' ? (
				<RegexPane pane={pane} />
			) : pane.kind === 'history' ? (
				<HistoryView dir={pane.launch.cwd ?? ''} />
			) : (
				<TerminalView isActive={isActive} pane={pane} />
			)}
		</PaneBoundary>
	);

	return (
		<section
			aria-label={pane.title}
			className={styles.pane}
			data-current={(isSplit && isActive) || undefined}
			data-pane-frame={pane.id}
			onContextMenu={(event) =>
				showMenu(event, paneMenu(pane, tab, event), {
					label: texts.pane.menu,
				})
			}
			// whatever it shows (a diff, a query, a request), a press or the focus in it
			// makes it the pane the keys of the app act on
			onFocusCapture={() => {
				if (!isActive) focusPane(pane.id);
			}}
			onPointerDownCapture={() => {
				if (!isActive) focusPane(pane.id);
			}}
			onPointerLeave={() => stepAside()}
			onPointerMoveCapture={stepAside}
		>
			{isSplit && (
				<header className={styles.paneHead} {...drag}>
					<PaneIcon pane={pane} tabIcon={tab.icon} />
					<span className={styles.paneTitle}>{pane.title}</span>
					<Tooltip
						content={withKeys(
							isZoomed ? texts.pane.restore : texts.pane.maximize,
							keys.zoomPane,
						)}
						describes={false}
					>
						<Button
							aria-pressed={isZoomed}
							icon={isZoomed ? 'minimize' : 'maximize'}
							iconOnly
							onClick={() => zoomPane(pane.id)}
							size='sm'
							variant='ghost'
						>
							{isZoomed
								? texts.pane.restore
								: texts.pane.maximize}
						</Button>
					</Tooltip>
					<Tooltip
						content={withKeys(texts.pane.close, keys.closePane)}
						describes={false}
					>
						<Button
							icon='close'
							iconOnly
							onClick={() => closePane(pane.id)}
							size='sm'
							variant='ghost'
						>
							{texts.pane.close}
						</Button>
					</Tooltip>
				</header>
			)}
			{(pane.agent || hasClaude) && <PinnedPrompt pane={pane} />}
			<div className={styles.paneBody}>
				{isClosedByTab ? (
					content
				) : (
					<PaneCloser
						hint={withKeys(texts.pane.close, keys.closePane)}
						onClose={() => closePane(pane.id)}
					>
						{content}
					</PaneCloser>
				)}
				{pane.kind === 'agent' && (
					<SpareShell isActive={isActive} paneId={pane.id} />
				)}
				<PaneAsks paneId={pane.id} />
				<div className={styles.corner}>
					{pane.exitCode !== undefined && (
						<>
							<Badge tone='warning'>
								{texts.terminal.exited(pane.exitCode)}
							</Badge>
							{pane.kind === 'terminal' &&
								!pane.agent &&
								!pane.flowId && (
									<Button
										icon='refresh'
										onClick={() => restartPane(pane.id)}
										size='sm'
										variant='outlined'
									>
										{texts.terminal.restart}
									</Button>
								)}
							<Button
								icon='close'
								onClick={() => closePane(pane.id)}
								size='sm'
								variant='outlined'
							>
								{texts.titleBar.close}
							</Button>
						</>
					)}
					{hasAvatar && (
						<span
							className={styles.avatar}
							data-status={look.status}
							ref={avatar}
						>
							{look.status === 'waiting' && (
								<span className={styles.bubble}>
									{texts.agents.status.waiting}
								</span>
							)}
							<AgentAvatar
								figure={look.figure}
								gesture={look.gesture}
								label={texts.avatars.label(
									pane.title,
									look.gesture
										? texts.avatars.doing[look.gesture]
										: texts.agents.status[look.status],
								)}
								mood={look.status}
								size={56}
							/>
						</span>
					)}
				</div>
			</div>
			{(pane.agent || hasClaude) && (
				<>
					{pane.exitCode === undefined && <Composer pane={pane} />}
					<AgentBar pane={pane} />
				</>
			)}
		</section>
	);
};

/** Props of the panes of a tab. */
export interface TabPanesProps {
	/** Where the tab is: among the tabs, or in a bar. */
	place: Side | 'main';
	tab: Tab;
}

/**
 * What a tab shows: its pane, or its panes side by side. A press on it, or the focus
 * in it, makes it the one with the keyboard.
 *
 * @param props - the tab, and where it is
 *
 * @returns the panes
 */
export const TabPanes = ({ place, tab }: TabPanesProps) => {
	const panels = useAtomValue(agentPanelsAtom);
	const closePanel = useSetAtom(closePanelAtom);
	const isCurrent = useAtomValue(workspaceAtom).activeTabId === tab.id;
	const focusTab = useSetAtom(focusTabAtom);
	const { zoom } = useContentZoom();
	const take = () => {
		if (!isCurrent) focusTab(tab.id);
	};

	const splitKey =
		place === 'main' ? 'vektora.split' : `vektora.split.${place}`;

	// a pane that fills the tab is shown alone: the others keep running behind it
	const zoomed = tab.panes.find(({ id }) => id === tab.zoomedPaneId);
	const frame = (pane: Pane) => {
		const framed = (
			<PaneFrame
				isActive={isCurrent && pane.id === tab.activePaneId}
				key={pane.id}
				pane={pane}
				tab={tab}
			/>
		);
		const shown = pane.agent && panels[pane.agent.id];

		// an agent with a panel shows it beside its terminal
		return shown && !shown.isClosed ? (
			<Splitter
				className={styles.split}
				defaultSize={55}
				end={
					<AgentPanelView
						onClose={() => closePanel(pane.agent!.id, true)}
						shown={shown}
					/>
				}
				key={pane.id}
				max={80}
				min={20}
				start={framed}
				storageKey='vektora.agent-panel'
			/>
		) : (
			framed
		);
	};

	// the panes share the tab as its layout says: a split inside a split
	const draw = (layout: PaneLayout, path: string): ReactNode => {
		if (typeof layout === 'string') {
			const pane = tab.panes.find(({ id }) => id === layout);

			return pane ? frame(pane) : null;
		}

		return (
			<Splitter
				className={styles.split}
				defaultSize={50}
				end={draw(layout.second, `${path}1`)}
				key={path}
				max={85}
				min={15}
				orientation={
					layout.direction === 'row' ? 'horizontal' : 'vertical'
				}
				start={draw(layout.first, `${path}0`)}
				storageKey={`${splitKey}${path}`}
			/>
		);
	};

	return (
		<div
			className={styles.workspace}
			data-current-tab={isCurrent || undefined}
			data-workspace
			key={tab.id}
			onFocusCapture={take}
			onPointerDownCapture={take}
			style={{ '--content-zoom': contentScale(zoom) } as CSSProperties}
		>
			{zoomed ? frame(zoomed) : draw(layoutOf(tab), '')}
		</div>
	);
};
