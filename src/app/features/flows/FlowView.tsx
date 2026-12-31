import {
	Badge,
	Button,
	DropdownMenu,
	DropdownMenuSeparator,
	EmptyState,
	Icon,
	Input,
	Splitter,
	useDialogs,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Flow, type FlowStep } from '../../ipc/ipc.model.ts';
import { configAtom } from '../../store/config.store.ts';
import { CLAUDE, commandPrompt, commandsFor } from '../agents/agents.model.ts';
import { harnessesAtom } from '../agents/agents.store.ts';
import { AgentAvatar } from '../agents/avatar/AgentAvatar.tsx';
import { figureFor } from '../agents/avatar/avatar.model.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { MenuEntry } from '../menus/menu.model.ts';
import { runsOpenAtom } from '../tasks/tasks.store.ts';
import { TerminalView } from '../terminal/TerminalView.tsx';
import { type Pane } from '../workspace/tabs.model.ts';
import { workspaceAtom } from '../workspace/workspace.store.ts';
import { type FlowDragItem, useFlowDrag } from './flow-drag.hook.ts';
import { asking, isLive, stepRun } from './flow-run.model.ts';
import {
	addStep,
	editsTogether,
	findStep,
	flowProblem,
	moveStep,
	newStep,
	removeStep,
	type StepPlace,
	stepsOf,
	updateStep,
} from './flow.model.ts';
import { FlowDialog } from './FlowDialog.tsx';
import { FlowNode } from './FlowNode.tsx';
import {
	dispatchFlowAtom,
	flowRunsAtom,
	flowsAtom,
	flowSelectionAtom,
	removeFlowAtom,
	saveFlowAtom,
	startFlowAtom,
} from './flows.store.ts';
import { StepDialog } from './StepDialog.tsx';
import { PaneClose } from '../workspace/pane-close/PaneClose.tsx';
import styles from './FlowView.module.css';

const RUN_TONES = {
	done: 'success',
	paused: 'warning',
	running: 'info',
	stopped: 'neutral',
} as const;

interface Edge {
	from: string;
	path: string;
	to: string;
}

/**
 * The lines between the steps of a stage and those of the next one, as the cards
 * are laid out now.
 *
 * @param canvas - what the cards are in
 * @param flow - the flow
 *
 * @returns the lines
 */
const measureEdges = (canvas: HTMLElement, flow: Flow): Edge[] => {
	const origin = canvas.getBoundingClientRect();
	const box = (stepId: string) => {
		const rect = canvas
			.querySelector(`[data-flow-step="${CSS.escape(stepId)}"]`)
			?.getBoundingClientRect();

		return (
			rect && {
				left: rect.left - origin.left,
				middle: rect.top - origin.top + Math.min(rect.height / 2, 36),
				right: rect.right - origin.left,
			}
		);
	};

	return flow.stages.flatMap((stage, index) =>
		stage.steps.flatMap((from) =>
			(flow.stages[index + 1]?.steps ?? []).flatMap((to) => {
				const start = box(from.id);
				const end = box(to.id);

				if (!start || !end) return [];

				const bend = Math.max(16, (end.left - start.right) / 2);

				return [
					{
						from: from.id,
						to: to.id,
						path: [
							`M ${start.right} ${start.middle}`,
							`C ${start.right + bend} ${start.middle},`,
							`${end.left - bend} ${end.middle},`,
							`${end.left} ${end.middle}`,
						].join(' '),
					},
				];
			}),
		),
	);
};

interface FlowViewProps {
	pane: Pane;
}

/**
 * A flow: its graph of stages above, where steps are dragged, configured and
 * watched, and below it the terminal of the step that is chosen. What an agent asks
 * (a permission, whether a folder is trusted) is answered in that terminal, by the
 * person; only gates and confirmations have buttons here.
 *
 * @param props - flow view props
 *
 * @returns flow view
 */
// eslint-disable-next-line complexity
export const FlowView = ({ pane }: FlowViewProps) => {
	const texts = useAppTexts().flows;
	const dialogs = useDialogs();
	const flow = useAtomValue(flowsAtom).find(({ id }) => id === pane.flowId);
	const run = useAtomValue(flowRunsAtom)[pane.flowId ?? ''];
	const harnesses = useAtomValue(harnessesAtom) ?? [];
	const { tabs } = useAtomValue(workspaceAtom);
	const [selection, setSelection] = useAtom(flowSelectionAtom);
	const saveFlow = useSetAtom(saveFlowAtom);
	const removeFlow = useSetAtom(removeFlowAtom);
	const startFlow = useSetAtom(startFlowAtom);
	const dispatch = useSetAtom(dispatchFlowAtom);
	const openRuns = useSetAtom(runsOpenAtom);
	// what is being written; until something is, the goal of the run there is: the
	// view may be opened again while it runs, or after it ended
	const [written, setGoal] = useState<string>();
	const goal = written ?? run?.goal ?? '';
	const [configuring, setConfiguring] = useState<string | null>(null);
	const [isSetting, setIsSetting] = useState(false);
	const [edges, setEdges] = useState<Edge[]>([]);
	const canvas = useRef<HTMLDivElement>(null);
	const isLocked = isLive(run);
	const drop = (current: Flow, item: FlowDragItem, place: StepPlace) => {
		if (item.stepId) void saveFlow(moveStep(current, item.stepId, place));
		else if (item.step)
			void saveFlow(addStep(current, newStep(item.step), place));
	};
	const { drag, start } = useFlowDrag(
		isLocked || !flow,
		(item, place) => flow && drop(flow, item, place),
	);
	const isDragging = drag !== null;

	// the lines follow the cards: measured once they are laid out, and again when
	// the room they have changes
	useLayoutEffect(() => {
		const element = canvas.current;

		if (!element || !flow) return;

		const measure = () => {
			const next = measureEdges(element, flow);

			setEdges((before) =>
				JSON.stringify(before) === JSON.stringify(next) ? before : next,
			);
		};
		const observer = new ResizeObserver(measure);

		measure();
		observer.observe(element);

		return () => observer.disconnect();
	}, [flow, run, isDragging]);

	if (!flow) return <EmptyState icon='workflow' title={texts.none} />;

	const selectedId = selection[flow.id];
	const selected = selectedId ? findStep(flow, selectedId) : undefined;
	const selectedRun = selected && stepRun(run, selected.id);
	const shownPane = tabs
		.flatMap(({ panes }) => panes)
		.find(({ id }) => id === selectedRun?.paneId);
	const problem = flowProblem(flow);
	const needs = asking(flow, run);
	// a step that is told the goal cannot be started with none
	const lacksGoal =
		goal.trim() === '' &&
		stepsOf(flow).some(({ prompt }) => prompt.includes('{goal}'));
	const palette: FlowDragItem[] = [
		...harnesses.map((harness) => {
			const command = commandsFor(harness, CLAUDE).find(
				({ featured }) => featured,
			);

			return {
				label: harness.name,
				step: {
					harness: harness.id,
					name: harness.name,
					prompt: command
						? commandPrompt(command, '{goal}')
						: '{goal}',
				} satisfies Partial<FlowStep>,
			};
		}),
		{
			label: texts.view.agent,
			step: { name: texts.view.agent, prompt: '{goal}' },
		},
		{
			label: texts.view.gate,
			step: {
				kind: 'gate',
				name: texts.view.gate,
				question: texts.templates.development.approveQuestion,
			},
		},
	];
	const paletteFigure = (item: FlowDragItem) => {
		const harness = harnesses.find(({ id }) => id === item.step?.harness);

		return figureFor(
			harness?.avatar,
			`${item.label} ${harness?.name ?? ''}`,
		);
	};
	const slot = (before: number) => (
		<div
			aria-hidden
			className={styles.slot}
			data-flow-drop={`before:${before}`}
			data-over={drag?.target === `before:${before}` || undefined}
		>
			<span>{texts.view.dropNew}</span>
		</div>
	);
	const stepDone = (stepId: string) => stepRun(run, stepId).status === 'ok';

	return (
		<div
			className={styles.flow}
			data-dragging={isDragging || undefined}
			data-flow={flow.id}
		>
			<header className={styles.bar}>
				<Icon name='workflow' />
				<h2 className={styles.name}>{flow.name}</h2>
				{run && (
					<Badge tone={RUN_TONES[run.status]}>
						{texts.runStatus[run.status]}
					</Badge>
				)}
				{run && run.rounds > 0 && (
					<span className={styles.round}>
						{texts.view.round(run.rounds + 1, flow.maxRounds + 1)}
					</span>
				)}
				<Input
					aria-label={texts.view.goal}
					className={styles.goal}
					disabled={isLocked}
					onChange={(event) => setGoal(event.target.value)}
					placeholder={texts.view.goalPlaceholder}
					value={isLocked ? (run?.goal ?? '') : goal}
				/>
				{isLocked ? (
					<Button
						icon='square'
						onClick={() =>
							void dispatch({
								flowId: flow.id,
								event: { type: 'stop' },
							})
						}
						variant='destructive'
					>
						{texts.view.stop}
					</Button>
				) : (
					<Button
						disabled={problem !== undefined || lacksGoal}
						icon='play'
						title={lacksGoal ? texts.view.goalNeeded : undefined}
						onClick={() =>
							void startFlow({ flow, goal: goal.trim() })
						}
						variant='filled'
					>
						{run ? texts.view.startAgain : texts.view.start}
					</Button>
				)}
				<DropdownMenu
					align='end'
					icon='more'
					label={texts.view.menu}
					variant='ghost'
				>
					<MenuEntry
						icon={MENU_ICONS.past}
						onSelect={() => openRuns(true)}
					>
						{texts.view.runs}
					</MenuEntry>
					<MenuEntry
						disabled={isLocked}
						icon={MENU_ICONS.configure}
						onSelect={() => setIsSetting(true)}
					>
						{texts.view.settings}
					</MenuEntry>
					<DropdownMenuSeparator />
					<MenuEntry
						icon={MENU_ICONS.remove}
						onSelect={async () => {
							const isSure = await dialogs.confirm({
								icon: 'trash',
								title: texts.view.removeConfirm(flow.name),
								tone: 'danger',
							});

							if (isSure) await removeFlow(flow.id);
						}}
						tone='danger'
					>
						{texts.view.remove}
					</MenuEntry>
				</DropdownMenu>
				<PaneClose />
			</header>
			{!isLocked && (
				<div
					aria-label={texts.view.palette}
					className={styles.palette}
					role='toolbar'
				>
					<span className={styles.paletteLabel}>
						{texts.view.palette}
					</span>
					{palette.map((item, index) => (
						<button
							className={styles.chip}
							data-palette={item.step?.kind ?? 'agent'}
							key={`${item.step?.harness ?? ''}:${index}`}
							// a click adds it as the last step; a drag chooses where
							onClick={() =>
								drop(flow, item, { before: flow.stages.length })
							}
							onPointerDown={start(item)}
							title={texts.view.addHint}
							type='button'
						>
							{item.step?.kind === 'gate' ? (
								<Icon name='user-check' size='sm' />
							) : (
								<AgentAvatar
									figure={paletteFigure(item)}
									mood='idle'
									size={20}
								/>
							)}
							{item.label}
						</button>
					))}
					{problem && (
						<span className={styles.problem} role='status'>
							{texts.problems[problem]}
						</span>
					)}
				</div>
			)}
			{run?.status === 'paused' && run.note && (
				<p className={styles.banner} data-tone='warning' role='status'>
					<Icon name='alert-triangle' size='sm' />
					{texts.notes[run.note]}
				</p>
			)}
			{run?.status === 'stopped' && run.note && (
				<p className={styles.banner} role='status'>
					<Icon name='info' size='sm' />
					{texts.notes[run.note]}
				</p>
			)}
			{isLocked && run?.finishing === 'checking' && (
				<p className={styles.banner} role='status'>
					<Icon name='loader' size='sm' />
					{texts.view.finishChecking}
				</p>
			)}
			{isLocked && run?.finishing === 'asking' && (
				<div className={styles.banner} data-tone='warning' role='alert'>
					<Icon name='user-check' size='sm' />
					<span>{texts.view.finishAsk}</span>
					{[true, false].map((ok) => (
						<Button
							key={String(ok)}
							onClick={() =>
								void dispatch({
									flowId: flow.id,
									event: { ok, type: 'finishAnswer' },
								})
							}
							size='sm'
							variant={ok ? 'filled' : 'outlined'}
						>
							{ok ? texts.view.finishYes : texts.view.finishNo}
						</Button>
					))}
				</div>
			)}
			{needs.length > 0 && (
				<div className={styles.tray} role='status'>
					<Icon name='alert-circle' size='sm' />
					<span>{texts.view.needsYou}</span>
					{needs.map((step) => (
						<button
							className={styles.trayItem}
							key={step.id}
							onClick={() => {
								setSelection({
									...selection,
									[flow.id]: step.id,
								});
								canvas.current
									?.querySelector(
										`[data-flow-step="${CSS.escape(step.id)}"]`,
									)
									?.scrollIntoView({
										block: 'nearest',
										inline: 'center',
									});
							}}
							type='button'
						>
							{step.name}
						</button>
					))}
				</div>
			)}
			<Splitter
				className={styles.split}
				defaultSize={52}
				end={
					<section
						aria-label={
							selected
								? texts.view.terminalOf(selected.name)
								: undefined
						}
						className={styles.terminal}
					>
						{shownPane ? (
							<TerminalView
								isActive={false}
								isEmbedded
								key={shownPane.id}
								pane={shownPane}
							/>
						) : (
							<p className={styles.noTerminal}>
								{selectedRun?.runId
									? texts.view.headless
									: texts.view.noTerminal}
							</p>
						)}
					</section>
				}
				max={85}
				min={20}
				orientation='vertical'
				start={
					<div
						aria-label={texts.view.graph}
						className={styles.graph}
						role='group'
					>
						<div className={styles.canvas} ref={canvas}>
							<svg
								aria-hidden
								className={styles.edges}
								data-flow-edges
							>
								{edges.map(({ from, path, to }) => (
									<path
										d={path}
										data-done={stepDone(from) || undefined}
										data-live={
											stepRun(run, to).status ===
												'running' || undefined
										}
										key={`${from}:${to}`}
									/>
								))}
							</svg>
							{flow.stages.length === 0 && (
								<div
									className={styles.empty}
									data-flow-drop='before:0'
									data-over={
										drag?.target === 'before:0' || undefined
									}
								>
									{texts.view.empty}
								</div>
							)}
							{flow.stages.length > 0 && slot(0)}
							{flow.stages.map((stage, index) => (
								// stages have no id of their own: their place is who they are
								<Fragment key={index}>
									<section
										aria-label={texts.view.stage(index + 1)}
										className={styles.stage}
										data-current={
											(isLocked &&
												run?.stage === index) ||
											undefined
										}
										data-flow-drop={`stage:${index}`}
										data-over={
											drag?.target === `stage:${index}` ||
											undefined
										}
										data-stage={index}
									>
										<header className={styles.stageHead}>
											<span>
												{texts.view.stage(index + 1)}
											</span>
											{stage.steps.length > 1 && (
												<button
													className={styles.join}
													data-join={stage.join}
													disabled={isLocked}
													onClick={() =>
														void saveFlow({
															...flow,
															stages: flow.stages.map(
																(other) =>
																	other ===
																	stage
																		? {
																				...other,
																				join:
																					other.join ===
																					'any'
																						? 'all'
																						: 'any',
																			}
																		: other,
															),
														})
													}
													title={
														texts.view.joinToggle
													}
													type='button'
												>
													{stage.join === 'any'
														? texts.view.joinAny
														: texts.view.joinAll}
												</button>
											)}
										</header>
										{stage.steps.map((step) => (
											<FlowNode
												flow={flow}
												isSelected={
													selectedId === step.id
												}
												key={step.id}
												onConfigure={() =>
													setConfiguring(step.id)
												}
												onDragStart={start({
													stepId: step.id,
													label: step.name,
												})}
												onRemove={() =>
													void saveFlow(
														removeStep(
															flow,
															step.id,
														),
													)
												}
												onSelect={() =>
													setSelection({
														...selection,
														[flow.id]: step.id,
													})
												}
												run={run}
												step={step}
											/>
										))}
										{editsTogether(stage) && (
											<p className={styles.warning}>
												<Icon
													name='alert-triangle'
													size='sm'
												/>
												{texts.view.editsTogether}
											</p>
										)}
										<div
											aria-hidden
											className={styles.parallel}
										>
											{texts.view.dropParallel}
										</div>
									</section>
									{slot(index + 1)}
								</Fragment>
							))}
						</div>
					</div>
				}
				storageKey='vektora.flow-terminal'
			/>
			{configuring && findStep(flow, configuring) && (
				<StepDialog
					flow={flow}
					onClose={() => setConfiguring(null)}
					onSave={(step) => saveFlow(updateStep(flow, step.id, step))}
					step={findStep(flow, configuring)!}
				/>
			)}
			{isSetting && (
				<FlowDialog
					flow={flow}
					onClose={() => setIsSetting(false)}
					onSave={saveFlow}
				/>
			)}
		</div>
	);
};
