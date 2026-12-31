import {
	Button,
	SegmentedControl,
	Select,
	SettingsGroup,
	SettingsRow,
	Switch,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import {
	type AgentOpening,
	type AgentsConfig,
	type StartWith,
} from '../../ipc/ipc.model.ts';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';
import { activeProviderAtom, agentOpeningAtom } from '../agents/agents.store.ts';
import { liveControls } from '../agents/bar/agent-bar.model.ts';
import {
	ASK_MARGIN_RANGE,
	readAskMargin,
} from '../claude/asks/ask-margin.model.ts';
import { boardAtom } from '../board/boards.store.ts';
import { LiveSlider } from './LiveSlider.tsx';

/** How often the usage may be asked for, in minutes; 0 for never. */
const EVERY = [0, 1, 5, 15, 30] as const;

const NO_START: StartWith = { effort: '', model: '' };

/** How the avatars move. */
const AVATAR_MOTIONS = ['screen', 'steady', 'still'] as const;

/** How much room is left at the sides of what Claude asks. */
const CARD_PADDINGS = ['tight', 'normal', 'wide', 'custom'] as const;

/** Where Claude asks of itself. */
const SURVEY_PLACES = ['notice', 'terminal', 'off'] as const;

/** The settings of the agents, and the way to change some of them. */
const useAgentsConfig = () => {
	const agents = useAtomValue(draftOf('agents'))?.agents;
	const updateConfig = useSetAtom(updateDraftAtom);
	const setAgents = (change: Partial<AgentsConfig>) =>
		void updateConfig((current) => ({
			...current,
			agents: { ...current.agents, ...change },
		}));

	return [agents, setAgents] as const;
};

/**
 * How an agent is worked with: what opening one does, where what is typed goes, and how
 * often its tool is asked for the usage.
 *
 * @returns the settings of working with agents
 */
export const AgentWorkSettings = () => {
	const { agentBar, agentSettings: texts, tabConfig } = useAppTexts();
	const provider = useAtomValue(activeProviderAtom);
	const providers = useAtomValue(draftOf('providers'))?.providers;
	const [agents, setAgents] = useAgentsConfig();
	const opening = agents?.openWith ?? 'claude';

	if (!agents) return null;

	const controls = liveControls(
		providers?.find(({ id }) => id === provider?.id),
	);
	const start = agents.startWith[provider?.id ?? ''] ?? NO_START;
	const startWith = (change: Partial<StartWith>) =>
		provider &&
		setAgents({
			startWith: {
				...agents.startWith,
				[provider.id]: { ...start, ...change },
			},
		});

	return (
		<SettingsGroup title={texts.working}>
			<SettingsRow hint={texts.openWithHint} label={texts.openWith}>
				<SegmentedControl
					aria-label={texts.openWith}
					onValueChange={(openWith) => setAgents({ openWith })}
					options={[
						{ label: texts.openClaude, value: 'claude' },
						{ label: texts.openTerminal, value: 'terminal' },
					]}
					size='sm'
					value={opening}
				/>
			</SettingsRow>
			{controls?.hasModel && (
				<SettingsRow
					hint={tabConfig.generalHint}
					label={agentBar.startModel}
				>
					<Select
						onChange={(event) =>
							startWith({ model: event.target.value })
						}
						options={[
							{ label: tabConfig.asClaude, value: '' },
							...controls.models.map((value) => ({
								label:
									value.charAt(0).toUpperCase() +
									value.slice(1),
								value,
							})),
						]}
						value={start.model}
					/>
				</SettingsRow>
			)}
			{controls?.hasEffort && (
				<SettingsRow
					hint={tabConfig.generalHint}
					label={agentBar.startEffort}
				>
					<Select
						onChange={(event) =>
							startWith({ effort: event.target.value })
						}
						options={[
							{ label: tabConfig.asClaude, value: '' },
							...controls.efforts.map((value) => ({
								label: agentBar.efforts[value] ?? value,
								value,
							})),
						]}
						value={start.effort}
					/>
				</SettingsRow>
			)}
			<SettingsRow hint={texts.typeThroughHint} label={texts.typeThrough}>
				<Switch
					checked={agents.typeThrough}
					onChange={(event) =>
						setAgents({ typeThrough: event.target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow
				hint={texts.shellAfterExitHint}
				label={texts.shellAfterExit}
			>
				<Switch
					checked={agents.shellAfterExit}
					onChange={(event) =>
						setAgents({ shellAfterExit: event.target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow
				hint={texts.usageMinutesHint}
				label={texts.usageMinutes}
			>
				<Select
					onChange={(event) =>
						setAgents({
							usageMinutes: Number(event.target.value),
						})
					}
					options={[
						...EVERY,
						// one written by hand in the file
						...(EVERY.some(
							(minutes) => minutes === agents.usageMinutes,
						)
							? []
							: [agents.usageMinutes]),
					].map((minutes) => ({
						label: texts.every(minutes),
						value: String(minutes),
					}))}
					value={String(agents.usageMinutes)}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};

/**
 * Where the avatar of an agent is seen.
 *
 * @returns the settings of the avatars
 */
export const AvatarSettings = () => {
	const { agentSettings: texts, interface: look } = useAppTexts();
	const [agents, setAgents] = useAgentsConfig();

	if (!agents) return null;

	return (
		<SettingsGroup title={texts.avatars}>
			<SettingsRow hint={look.avatarHint} label={look.avatar}>
				<Switch
					checked={agents.avatarInTerminal}
					onChange={(event) =>
						setAgents({
							avatarInTerminal: event.target.checked,
						})
					}
				/>
			</SettingsRow>
			<SettingsRow
				hint={look.avatarInClaudeHint}
				label={look.avatarInClaude}
			>
				<Switch
					checked={agents.avatarInClaude}
					onChange={(event) =>
						setAgents({ avatarInClaude: event.target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow
				hint={texts.avatarMotionHint}
				label={texts.avatarMotion}
			>
				<SegmentedControl
					aria-label={texts.avatarMotion}
					onValueChange={(avatarMotion) =>
						setAgents({ avatarMotion })
					}
					options={AVATAR_MOTIONS.map((value) => ({
						label: texts.avatarMotions[value],
						value,
					}))}
					size='sm'
					value={
						AVATAR_MOTIONS.find(
							(value) => value === agents.avatarMotion,
						) ?? 'steady'
					}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};

/**
 * How what Claude asks is answered in the app.
 *
 * @returns the settings of the cards
 */
export const AgentCardsSettings = () => {
	const { agentSettings: texts } = useAppTexts();
	const [agents, setAgents] = useAgentsConfig();

	if (!agents) return null;

	return (
		<SettingsGroup title={texts.cards}>
			<SettingsRow
				hint={texts.cardsPaddingHint}
				label={texts.cardsPadding}
			>
				<SegmentedControl
					aria-label={texts.cardsPadding}
					onValueChange={(cardsPadding) =>
						setAgents({ cardsPadding })
					}
					options={CARD_PADDINGS.map((value) => ({
						label: texts.cardsPaddings[value],
						value,
					}))}
					size='sm'
					value={
						CARD_PADDINGS.find(
							(value) => value === agents.cardsPadding,
						) ?? 'normal'
					}
				/>
			</SettingsRow>{' '}
			{agents.cardsPadding === 'custom' && (
				<SettingsRow label={texts.cardsMargin}>
					<LiveSlider
						aria-label={texts.cardsMargin}
						formatValue={(value) => `${value} px`}
						onValueChange={(cardsMargin) =>
							setAgents({ cardsMargin })
						}
						showValue
						{...ASK_MARGIN_RANGE}
						value={readAskMargin(agents.cardsMargin)}
					/>
				</SettingsRow>
			)}
			<SettingsRow hint={texts.surveysHint} label={texts.surveys}>
				<SegmentedControl
					aria-label={texts.surveys}
					onValueChange={(surveys) => setAgents({ surveys })}
					options={SURVEY_PLACES.map((value) => ({
						label: texts.surveyPlaces[value],
						value,
					}))}
					size='sm'
					value={
						SURVEY_PLACES.find(
							(value) => value === agents.surveys,
						) ?? 'notice'
					}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};

/**
 * What is kept of what the person asked the agents.
 *
 * @returns the settings of the messages to agents
 */
export const AgentPromptsSettings = () => {
	const { agentSettings: texts, prompts } = useAppTexts();
	const [agents, setAgents] = useAgentsConfig();
	const setBoard = useSetAtom(boardAtom);

	if (!agents) return null;

	return (
		<SettingsGroup title={texts.asked}>
			<SettingsRow hint={texts.pinPromptHint} label={texts.pinPrompt}>
				<Switch
					checked={agents.pinPrompt}
					onChange={(event) =>
						setAgents({ pinPrompt: event.target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.keepPromptsHint} label={texts.keepPrompts}>
				<Switch
					checked={agents.keepPrompts}
					onChange={(event) =>
						setAgents({ keepPrompts: event.target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.seePromptsHint} label={texts.seePrompts}>
				<Button
					icon='history'
					// over the settings, which are there again when it closes
					onClick={() => setBoard('prompts')}
					size='sm'
					variant='outlined'
				>
					{prompts.title}
				</Button>
			</SettingsRow>
		</SettingsGroup>
	);
};
