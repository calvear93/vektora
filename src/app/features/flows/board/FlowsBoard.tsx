import {
	Badge,
	Board,
	Button,
	Icon,
	Textarea,
	useDialogs,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type Flow } from '../../../ipc/ipc.model.ts';
import { BoardGroup, BoardItem, chooseByKey } from '../../board/BoardList.tsx';
import { boardAtom } from '../../board/boards.store.ts';
import { filesDirAtom } from '../../files/files.store.ts';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { showMenu } from '../../menus/menu.model.ts';
import { folderName } from '../../workspace/tabs.model.ts';
import { colorProps } from '../../workspace/tabs/tab-color.model.ts';
import { flowFrom, TEMPLATE_IDS } from '../flow-templates.ts';
import { asking, isLive, stepRun } from '../flow-run.model.ts';
import { flowProblem, newFlow, stepsOf } from '../flow.model.ts';
import {
	flowRunsAtom,
	flowsAtom,
	openFlowAtom,
	removeFlowAtom,
	saveFlowAtom,
	startFlowAtom,
} from '../flows.store.ts';
import styles from './FlowsBoard.module.css';

/** The stages of a flow in a line: what runs one after the other, and at the same time. */
const Stages = ({ flow }: { flow: Flow }) => {
	const run = useAtomValue(flowRunsAtom)[flow.id];

	return (
		<ol className={styles.stages}>
			{flow.stages.map((stage) => (
				<li key={stage.steps.map(({ id }) => id).join('+')}>
					{stage.steps.map((step) => (
						<span
							className={styles.step}
							data-kind={step.kind}
							data-status={
								run ? stepRun(run, step.id).status : undefined
							}
							key={step.id}
							{...colorProps(
								step.color as Parameters<typeof colorProps>[0],
							)}
						>
							{step.name}
						</span>
					))}
				</li>
			))}
		</ol>
	);
};

/** A flow that is kept: its stages, what to ask it and what can be done with it. */
const FlowDetail = ({ flow, onClose }: { flow: Flow; onClose: () => void }) => {
	const texts = useAppTexts().flows;
	const dialogs = useDialogs();
	const run = useAtomValue(flowRunsAtom)[flow.id];
	const openFlow = useSetAtom(openFlowAtom);
	const saveFlow = useSetAtom(saveFlowAtom);
	const startFlow = useSetAtom(startFlowAtom);
	const removeFlow = useSetAtom(removeFlowAtom);
	const [goal, setGoal] = useState(run?.goal ?? '');
	const problem = flowProblem(flow);
	const agents = stepsOf(flow).filter(({ kind }) => kind === 'agent').length;
	const isRunning = isLive(run);

	return (
		<article className={styles.detail}>
			<header className={styles.head}>
				<h3>{flow.name}</h3>
				{flow.folder && <code>{flow.folder}</code>}
			</header>
			<Stages flow={flow} />
			{isRunning ? (
				<p className={styles.note}>{run?.goal}</p>
			) : (
				<form
					className={styles.goal}
					data-cwd={flow.folder || undefined}
					onSubmit={(event) => {
						event.preventDefault();
						onClose();
						openFlow(flow);
						void startFlow({ flow, goal: goal.trim() });
					}}
				>
					<Textarea
						aria-label={texts.view.goal}
						data-takes-files
						disabled={problem !== undefined}
						onChange={(event) => setGoal(event.currentTarget.value)}
						placeholder={texts.view.goalPlaceholder}
						rows={3}
						value={goal}
					/>
					<p className={styles.note}>
						{problem
							? texts.problems[problem]
							: texts.board.spends(agents)}
					</p>
					<Button
						disabled={problem !== undefined || !goal.trim()}
						icon='play'
						size='sm'
						type='submit'
					>
						{texts.board.start}
					</Button>
				</form>
			)}
			<footer className={styles.actions}>
				<Button
					icon='workflow'
					onClick={() => {
						onClose();
						openFlow(flow);
					}}
					size='sm'
					variant='outlined'
				>
					{isRunning ? texts.board.follow : texts.board.edit}
				</Button>
				<Button
					icon='copy'
					onClick={() =>
						void saveFlow({
							...structuredClone(flow),
							id: crypto.randomUUID(),
							name: texts.board.copyOf(flow.name),
						})
					}
					size='sm'
					variant='ghost'
				>
					{texts.board.duplicate}
				</Button>
				<Button
					icon='trash'
					onClick={() =>
						void dialogs
							.confirm({
								confirmLabel: texts.board.remove,
								message: texts.board.removeMessage,
								title: texts.board.removeTitle(flow.name),
								tone: 'danger',
							})
							.then(async (isSure) => {
								if (isSure) await removeFlow(flow.id);
							})
					}
					size='sm'
					variant='ghost'
				>
					{texts.board.remove}
				</Button>
			</footer>
		</article>
	);
};

/**
 * The window of the flows: the ones that are kept, to start or follow one, and the
 * templates a new one is made from.
 *
 * @returns flows board
 */
export const FlowsBoard = () => {
	const texts = useAppTexts().flows;
	const [board, setBoard] = useAtom(boardAtom);
	const flows = useAtomValue(flowsAtom);
	const runs = useAtomValue(flowRunsAtom);
	const folder = useAtomValue(filesDirAtom) ?? '';
	const openFlow = useSetAtom(openFlowAtom);
	const saveFlow = useSetAtom(saveFlowAtom);
	// none, the templates
	const [chosenId, setChosenId] = useState<string | null>(
		() =>
			flows.find((flow) => asking(flow, runs[flow.id]).length > 0)?.id ??
			flows.find(({ id }) => isLive(runs[id]))?.id ??
			null,
	);
	const chosen = flows.find(({ id }) => id === chosenId);
	const close = () => setBoard(null);

	if (board !== 'flows') return null;

	const create = async (flow: Flow) => {
		await saveFlow(flow);
		close();
		openFlow(flow);
	};

	return (
		<Board
			icon='workflow'
			onOpenChange={close}
			open
			side={
				<div
					onKeyDown={(event) =>
						chooseByKey(
							event,
							flows.length + 1,
							flows.findIndex(({ id }) => id === chosenId) + 1,
							(index) =>
								setChosenId(flows[index - 1]?.id ?? null),
						)
					}
					role='presentation'
				>
					<BoardGroup>
						<BoardItem
							isChosen={!chosen}
							leading={<Icon name='plus' size='sm' />}
							onClick={() => setChosenId(null)}
							title={texts.newFlow}
						/>
					</BoardGroup>
					{flows.length > 0 && (
						<BoardGroup label={texts.board.yours}>
							{flows.map((flow) => (
								<BoardItem
									data-flow-entry={flow.id}
									detail={
										flow.folder
											? folderName(flow.folder)
											: texts.board.noFolder
									}
									isChosen={flow === chosen}
									key={flow.id}
									leading={<Icon name='workflow' size='sm' />}
									onClick={() => setChosenId(flow.id)}
									onContextMenu={(event) =>
										showMenu(
											event,
											[
												{
													id: 'open',
													icon: MENU_ICONS.edit,
													label: texts.board.edit,
													onSelect: () => {
														close();
														openFlow(flow);
													},
												},
											],
											{ label: flow.name },
										)
									}
									onDoubleClick={() => {
										close();
										openFlow(flow);
									}}
									title={flow.name}
									trailing={
										asking(flow, runs[flow.id]).length >
										0 ? (
											<Badge tone='warning'>
												{texts.view.needsYou}
											</Badge>
										) : (
											isLive(runs[flow.id]) && (
												<Badge tone='info'>
													{texts.runStatus.running}
												</Badge>
											)
										)
									}
								/>
							))}
						</BoardGroup>
					)}
				</div>
			}
			sideLabel={texts.board.yours}
			title={texts.title}
		>
			{chosen ? (
				<FlowDetail flow={chosen} key={chosen.id} onClose={close} />
			) : (
				<div className={styles.detail}>
					<p className={styles.lead}>{texts.hint}</p>
					<ul className={styles.templates}>
						{TEMPLATE_IDS.map((id) => {
							const flow = flowFrom(id, texts.templates, folder);

							return (
								<li key={id}>
									<button
										className={styles.template}
										onClick={() => void create(flow)}
										type='button'
									>
										<strong>{flow.name}</strong>
										<span>{texts.board.about[id]}</span>
										<Stages flow={flow} />
									</button>
								</li>
							);
						})}
						<li>
							<button
								className={styles.template}
								onClick={() =>
									void create(
										newFlow({
											folder,
											name: texts.newFlow,
										}),
									)
								}
								type='button'
							>
								<strong>{texts.blank}</strong>
								<span>{texts.board.blankHint}</span>
							</button>
						</li>
					</ul>
				</div>
			)}
		</Board>
	);
};
