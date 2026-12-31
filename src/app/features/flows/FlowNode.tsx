import {
	Button,
	DropdownMenu,
	DropdownMenuSeparator,
	Icon,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { type PointerEvent, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Flow, type FlowStep } from '../../ipc/ipc.model.ts';
import { configAtom } from '../../store/config.store.ts';
import { harnessesAtom } from '../agents/agents.store.ts';
import { AgentAvatar } from '../agents/avatar/AgentAvatar.tsx';
import { type AvatarMood, figureFor } from '../agents/avatar/avatar.model.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { MenuEntry } from '../menus/menu.model.ts';
import { getSession } from '../terminal/terminal.registry.ts';
import { focusTabAtom, workspaceAtom } from '../workspace/workspace.store.ts';
import {
	type FlowEvent,
	type FlowRun,
	isLive,
	stepRun,
	type StepStatus,
} from './flow-run.model.ts';
import { findStep } from './flow.model.ts';
import { dispatchFlowAtom } from './flows.store.ts';
import styles from './FlowView.module.css';

const MOODS: Record<StepStatus, AvatarMood> = {
	asking: 'waiting',
	checking: 'running',
	failed: 'error',
	idle: 'idle',
	ok: 'ended',
	running: 'working',
	stopped: 'ended',
};

/** What an agent that said nothing is typed, to have it say how its step went. */
const NUDGE =
	"Tell the flow how this step went: run vektora-cli flow done --ok --summary 'ONE LINE' or vektora-cli flow done --fail 'WHY'.\r";

interface FlowNodeProps {
	flow: Flow;
	isSelected: boolean;
	run: FlowRun | undefined;
	step: FlowStep;
	onConfigure: () => void;
	onDragStart: (event: PointerEvent<HTMLElement>) => void;
	onRemove: () => void;
	onSelect: () => void;
}

/**
 * A step of a flow, as a card of its graph: who runs it, how it is, what it wants
 * of the person, and its menu. While the flow runs it cannot be dragged or changed.
 *
 * @param props - flow node props
 *
 * @returns flow node
 */

export const FlowNode = ({
	flow,
	isSelected,
	onConfigure,
	onDragStart,
	onRemove,
	onSelect,
	run,
	step,
}: FlowNodeProps) => {
	const texts = useAppTexts().flows;
	const harnesses = useAtomValue(harnessesAtom);
	const { tabs } = useAtomValue(workspaceAtom);
	const dispatch = useSetAtom(dispatchFlowAtom);
	const focusTab = useSetAtom(focusTabAtom);
	const [isMenuOpen, setIsMenuOpen] = useState(false);
	const state = stepRun(run, step.id);
	const isLocked = isLive(run);
	const isGate = step.kind === 'gate';
	const harness = harnesses?.find(({ id }) => id === step.harness);
	const tab = tabs.find(({ panes }) =>
		panes.some(({ id }) => id === state.paneId),
	);
	const tell = (event: FlowEvent) =>
		void dispatch({ flowId: flow.id, event });
	const answer = (ok: boolean) =>
		tell({ stepId: step.id, ok, type: 'answer' });
	const command = step.prompt.trim().split(/\s/u)[0] ?? '';
	const rule =
		step.onFail === 'back'
			? texts.node.back(
					findStep(flow, step.backTo)?.name ?? '?',
					step.maxLoops,
				)
			: step.onFail === 'retry'
				? texts.node.retry(step.maxLoops)
				: '';

	return (
		<article
			aria-label={step.name}
			className={styles.node}
			data-flow-step={step.id}
			data-kind={step.kind}
			data-locked={isLocked || undefined}
			data-selected={isSelected || undefined}
			data-status={state.status}
			onPointerDown={onDragStart}
		>
			<button
				aria-pressed={isSelected}
				className={styles.nodeMain}
				onClick={onSelect}
				type='button'
			>
				{isGate ? (
					<span className={styles.gateIcon}>
						<Icon name='user-check' />
					</span>
				) : (
					<AgentAvatar
						figure={figureFor(
							harness?.avatar,
							`${step.name} ${harness?.name ?? ''}`,
						)}
						mood={MOODS[state.status]}
						size={32}
					/>
				)}
				<span className={styles.nodeText}>
					<span className={styles.nodeName}>{step.name}</span>
					<span className={styles.nodeSub}>
						{isGate
							? texts.view.gate
							: [
									harness?.name ?? texts.node.noHarness,
									command.startsWith('/') ? command : '',
								]
									.filter(Boolean)
									.join(' · ')}
					</span>
				</span>
			</button>
			{/* a menu with nothing to choose keeps the keyboard on its button: Escape
			    closes it from there too */}
			<div
				className={styles.nodeMenu}
				data-no-drag
				onKeyDown={(event) => {
					if (event.key === 'Escape') setIsMenuOpen(false);
				}}
				role='presentation'
			>
				<DropdownMenu
					align='end'
					icon='more'
					label={texts.node.menu(step.name)}
					onOpenChange={setIsMenuOpen}
					open={isMenuOpen}
					variant='ghost'
				>
					{tab && (
						<MenuEntry
							icon={MENU_ICONS.terminal}
							onSelect={() => focusTab(tab.id)}
						>
							{texts.node.terminal}
						</MenuEntry>
					)}
					<MenuEntry
						disabled={isLocked}
						icon={MENU_ICONS.configure}
						onSelect={onConfigure}
					>
						{texts.node.configure}
					</MenuEntry>
					{isLocked &&
						['asking', 'failed', 'stopped'].includes(
							state.status,
						) &&
						!isGate && (
							<MenuEntry
								icon={MENU_ICONS.retry}
								onSelect={() =>
									tell({ stepId: step.id, type: 'retry' })
								}
							>
								{texts.node.retryNow}
							</MenuEntry>
						)}
					{isLocked && !['idle', 'ok'].includes(state.status) && (
						<MenuEntry
							icon={MENU_ICONS.skip}
							onSelect={() =>
								tell({ stepId: step.id, type: 'skip' })
							}
						>
							{texts.node.skip}
						</MenuEntry>
					)}
					<DropdownMenuSeparator />
					<MenuEntry
						disabled={isLocked}
						icon={MENU_ICONS.remove}
						onSelect={onRemove}
						tone='danger'
					>
						{texts.node.remove}
					</MenuEntry>
				</DropdownMenu>
			</div>
			<div className={styles.nodeFoot}>
				<span className={styles.status} data-status={state.status}>
					{texts.status[state.status]}
				</span>
				{rule && <span className={styles.rule}>{rule}</span>}
				{state.fails > 0 && step.onFail !== 'notify' && (
					<span className={styles.rule}>
						{texts.node.fails(state.fails, step.maxLoops)}
					</span>
				)}
			</div>
			{state.text && state.status !== 'asking' && (
				<p className={styles.delivered} title={state.text}>
					{state.text}
				</p>
			)}
			{state.status === 'asking' && isLive(run) && (
				<div className={styles.ask} data-no-drag role='alert'>
					<p>
						{state.ask === 'gate'
							? step.question || step.name
							: state.ask === 'confirm'
								? texts.node.askConfirm
								: texts.node.askSilent}
					</p>
					{state.ask !== 'gate' && state.text && (
						<p className={styles.delivered} title={state.text}>
							{state.text}
						</p>
					)}
					<div className={styles.askActions}>
						<Button
							onClick={() => answer(true)}
							size='sm'
							variant='filled'
						>
							{state.ask === 'gate'
								? texts.node.approve
								: texts.node.markDone}
						</Button>
						<Button
							onClick={() => answer(false)}
							size='sm'
							variant='outlined'
						>
							{state.ask === 'gate'
								? texts.node.notYet
								: texts.node.markFailed}
						</Button>
						{state.ask === 'silent' &&
							state.paneId &&
							getSession(state.paneId) && (
								<Button
									onClick={() => {
										getSession(state.paneId!)?.type(NUDGE);
										tell({
											stepId: step.id,
											type: 'nudged',
										});
									}}
									size='sm'
									variant='ghost'
								>
									{texts.node.nudge}
								</Button>
							)}
					</div>
				</div>
			)}
		</article>
	);
};
