import {
	Button,
	Input,
	Textarea,
	Tooltip,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useId, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	type Harness,
	type HarnessCommand,
	type StartWith,
} from '../../../ipc/ipc.model.ts';
import { configOf } from '../../../store/config.store.ts';
import { showMenu } from '../../menus/menu.model.ts';
import { openDocumentAtom } from '../../workspace/workspace.store.ts';
import { CLAUDE, commandPrompt, commandsFor } from '../agents.model.ts';
import {
	activeProviderAtom,
	canOpenAgentAtom,
	shownPinsAtom,
	startAgentAtom,
	togglePinAtom,
} from '../agents.store.ts';
import { liveControls } from '../bar/agent-bar.model.ts';
import { ACCESS_MODES, entryMode } from '../../claude/access.model.ts';
import { changeAccessOfAtom } from '../../claude/claude.store.ts';
import { EffortMark, ModelMark, ModeMark } from '../bar/SessionMark.tsx';
import { SessionMenu } from '../bar/SessionMenu.tsx';
import { useHarnessMenu } from '../harness-menu.hook.tsx';
import { HarnessMark } from '../HarnessMark.tsx';
import { AgentCard } from '../open/AgentCard.tsx';
import { agentGroups } from '../open/open-agents.model.ts';
import { openAgentsAtom } from '../open/open-agents.store.ts';
import {
	keepStartAtom,
	tabConfigAtom,
} from '../../tab-config/tab-config.store.ts';
import { startOfFolder } from '../../workspace/folder-start.model.ts';
import styles from './HarnessDetail.module.css';

/** The value of a choice that follows the tool: a menu has no empty one. */
const USUAL = 'usual';

const nameOf = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

export interface HarnessDetailProps {
	harness: Harness;
	/** Closes the window: an agent started, or was gone to. */
	onClose: () => void;
}

/**
 * All there is of a harness: what it does, what to ask it and its commands, with every
 * agent that is open.
 *
 * @param props - harness detail props
 *
 * @returns harness detail
 */
export const HarnessDetail = ({ harness, onClose }: HarnessDetailProps) => {
	const { agentBar, agents: texts, tabConfig } = useAppTexts();
	const id = useId();
	const config = useAtomValue(configOf('agents', 'providers'));
	const provider = useAtomValue(activeProviderAtom);
	const canOpen = useAtomValue(canOpenAgentAtom);
	const isPinned = useAtomValue(shownPinsAtom).includes(harness.id);
	const agents = agentGroups(useAtomValue(openAgentsAtom)).flatMap(
		(group) => group.agents,
	);
	const startAgent = useSetAtom(startAgentAtom);
	const togglePin = useSetAtom(togglePinAtom);
	const keepStart = useSetAtom(keepStartAtom);
	const configure = useSetAtom(tabConfigAtom);
	const changeAccess = useSetAtom(changeAccessOfAtom);
	const openDocument = useSetAtom(openDocumentAtom);
	const menu = useHarnessMenu(onClose);
	const [ask, setAsk] = useState('');
	// the command whose arguments are being written
	const [asking, setAsking] = useState<HarnessCommand | null>(null);
	const commands = commandsFor(harness, provider?.id);
	const profile = config?.providers.find((known) => known.id === CLAUDE);
	const controls = liveControls(profile);
	const mode = entryMode(config?.agents.access[harness.path]?.mode);
	const startsWith = startOfFolder(config?.agents.starts ?? {}, harness.path);
	/** What it starts with when it says nothing of its own. */
	const general = config?.agents.startWith[CLAUDE];
	const usualOf = (said: string | undefined) =>
		said ? tabConfig.usual(said) : tabConfig.asClaude;
	const usualModel = usualOf(general?.model && nameOf(general.model));
	const usualEffort = usualOf(
		general?.effort && (agentBar.efforts[general.effort] ?? general.effort),
	);

	// the board closes once the agent is open: when it could not be started, what was
	// written for it is still here, under the reason
	const start = async (prompt?: string, opening?: 'claude' | 'terminal') => {
		if (await startAgent({ harness, opening, prompt })) onClose();
	};
	const run = (command: HarnessCommand, args?: string) =>
		start(commandPrompt(command, args));
	const startWith = (change: Partial<StartWith>) =>
		void keepStart({ change, path: harness.path });

	return (
		<article className={styles.detail} data-harness={harness.id}>
			<header className={styles.head}>
				<HarnessMark harness={harness} size={32} />
				<div className={styles.name}>
					<h3>{harness.name}</h3>
					<code>{harness.path}</code>
				</div>
				<Tooltip
					content={isPinned ? texts.unpin : texts.pin}
					describes={false}
				>
					<Button
						aria-pressed={isPinned}
						icon={isPinned ? 'pin-off' : 'pin'}
						iconOnly
						onClick={() => void togglePin(harness.id)}
						size='sm'
						variant='ghost'
					>
						{texts.pinOf(harness.name)}
					</Button>
				</Tooltip>
				<Tooltip content={tabConfig.open(true)} describes={false}>
					<Button
						icon='settings'
						iconOnly
						onClick={() => configure({ harnessId: harness.id })}
						size='sm'
						variant='ghost'
					>
						{texts.configureOf(harness.name)}
					</Button>
				</Tooltip>
				<Button
					icon='more'
					iconOnly
					onClick={(event) =>
						showMenu(event, menu(harness), {
							label: harness.name,
						})
					}
					size='sm'
					variant='ghost'
				>
					{texts.moreOf(harness.name)}
				</Button>
			</header>
			{harness.description && (
				<p className={styles.description}>{harness.description}</p>
			)}

				<>
					<form
						className={styles.ask}
						data-cwd={harness.path}
						onSubmit={(event) => {
							event.preventDefault();
							start(ask.trim() || undefined, 'claude');
						}}
					>
						<Textarea
							aria-label={texts.askOf(harness.name)}
							data-takes-files
							onChange={(event) =>
								setAsk(event.currentTarget.value)
							}
							onKeyDown={(event) => {
								if (
									event.key === 'Enter' &&
									!event.shiftKey &&
									!event.nativeEvent.isComposing
								) {
									event.preventDefault();
									event.currentTarget.form?.requestSubmit();
								}
							}}
							placeholder={texts.askHint}
							rows={3}
							value={ask}
						/>
						<div className={styles.with}>
							{controls?.hasModel && (
								<SessionMenu
									disabled={false}
									draw={(value) => (
										<ModelMark model={value} />
									)}
									label={agentBar.startModel}
									onChoose={(model) =>
										startWith({
											model: model === USUAL ? '' : model,
										})
									}
									options={[
										{ label: usualModel, value: USUAL },
										...controls.models.map((value) => ({
											hint: agentBar.modelHints[value],
											label: nameOf(value),
											value,
										})),
									]}
									text={
										nameOf(startsWith.model) ||
										texts.usualModel
									}
									title={agentBar.startModel}
									value={startsWith.model || USUAL}
								/>
							)}
							{controls?.hasEffort && (
								<SessionMenu
									disabled={false}
									draw={(value) => (
										<EffortMark
											effort={value}
											efforts={controls.efforts}
										/>
									)}
									label={agentBar.startEffort}
									onChoose={(effort) =>
										startWith({
											effort:
												effort === USUAL ? '' : effort,
										})
									}
									options={[
										{ label: usualEffort, value: USUAL },
										...controls.efforts.map((value) => ({
											label:
												agentBar.efforts[value] ??
												value,
											value,
										})),
									]}
									text={
										startsWith.effort
											? (agentBar.efforts[
													startsWith.effort
												] ?? startsWith.effort)
											: texts.usualEffort
									}
									title={agentBar.startEffort}
									value={startsWith.effort || USUAL}
								/>
							)}
							{controls?.hasMode && (
								<SessionMenu
									disabled={false}
									draw={(value) => <ModeMark mode={value} />}
									label={texts.entryMode}
									onChoose={(value) =>
										void changeAccess(harness.path, () => ({
											mode: value === USUAL ? '' : value,
										}))
									}
									options={[
										{
											hint: texts.modeOfClaudeHint,
											label: texts.modeOfClaude,
											value: USUAL,
										},
										...ACCESS_MODES.map((value) => ({
											hint: agentBar.modeHints[value],
											label:
												agentBar.modes[value] ?? value,
											value,
										})),
									]}
									text={
										mode
											? (agentBar.modes[mode] ?? mode)
											: texts.modeOfClaude
									}
									title={texts.entryModeHint}
									value={mode ?? USUAL}
								/>
							)}
							<span className={styles.space} />
							<Button
								icon='terminal'
								onClick={() => start(undefined, 'terminal')}
								size='sm'
								title={texts.onlyTerminal}
								variant='ghost'
							>
								{texts.terminal}
							</Button>
							<Button
								disabled={!provider && !canOpen}
								icon='play'
								size='sm'
								type='submit'
							>
								{texts.startClaude}
							</Button>
						</div>
					</form>

					{commands.length > 0 && (
						<section aria-labelledby={`${id}-commands`}>
							<h4 id={`${id}-commands`}>{texts.commands}</h4>
							<ul
								aria-label={texts.commandsOf(harness.name)}
								className={styles.commands}
							>
								{commands
									.toSorted(
										(one, other) =>
											Number(other.featured) -
											Number(one.featured),
									)
									.map((command) => (
										<li key={command.name}>
											<Tooltip
												content={
													command.description ||
													command.name
												}
											>
												<button
													aria-expanded={
														command.argumentHint
															? asking === command
															: undefined
													}
													className={styles.command}
													data-featured={
														command.featured ||
														undefined
													}
													disabled={!provider}
													onClick={() => {
														if (
															!command.argumentHint
														)
															return run(command);

														setAsking(
															asking === command
																? null
																: command,
														);
													}}
													type='button'
												>
													/{command.name}
												</button>
											</Tooltip>
										</li>
									))}
							</ul>
							{asking && (
								<form
									className={styles.args}
									key={asking.name}
									onSubmit={(event) => {
										event.preventDefault();
										run(
											asking,
											String(
												new FormData(
													event.currentTarget,
												).get('args') ?? '',
											),
										);
									}}
								>
									<code>/{asking.name}</code>
									<Input
										aria-label={texts.argumentsOf(
											asking.name,
										)}
										name='args'
										onKeyDown={(event) => {
											if (event.key !== 'Escape') return;

											event.preventDefault();
											event.stopPropagation();
											setAsking(null);
										}}
										placeholder={asking.argumentHint}
										ref={(field) =>
											field?.focus({
												preventScroll: true,
											})
										}
										size='sm'
										spellCheck={false}
									/>
									<Button icon='play' size='sm' type='submit'>
										{texts.run}
									</Button>
								</form>
							)}
						</section>
					)}

					<section aria-labelledby={`${id}-open`}>
						<h4 id={`${id}-open`}>{texts.open}</h4>
						{agents.length === 0 ? (
							<p className={styles.none}>{texts.noneOpen}</p>
						) : (
							<ul className={styles.agents}>
								{agents.map((agent) => (
									<AgentCard
										agent={agent}
										key={agent.pane.id}
										onGo={onClose}
										showsState
									/>
								))}
							</ul>
						)}
					</section>

					<footer className={styles.foot}>
						<Button
							icon='file-text'
							onClick={() => {
								onClose();
								openDocument({
									path: `${harness.path}/CLAUDE.md`,
								});
							}}
							size='sm'
							variant='ghost'
						>
							{texts.instructions}
						</Button>
					</footer>
				</>
		</article>
	);
};
