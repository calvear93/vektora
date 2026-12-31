import { useAtomValue } from 'jotai';
import { CLAUDE } from '../../features/agents/agents.model.ts';
import { agentSessionsAtom } from '../../features/agents/agents.store.ts';
import {
	liveControls,
	modelOf,
} from '../../features/agents/bar/agent-bar.model.ts';
import { ModelMark } from '../../features/agents/bar/SessionMark.tsx';
import { activePaneAtom } from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configOf } from '../../store/config.store.ts';
import styles from './StatusBar.module.css';

/** A model as it is written in a sentence. */
const nameOf = (model: string) =>
	model.charAt(0).toUpperCase() + model.slice(1);

/**
 * The model the current agent runs with and how hard it thinks, said quietly: its
 * tool hides them once it works, and the bar of the agent may be out of sight.
 *
 * @returns the model and the effort; nothing when the current pane has no agent that
 *   tells them
 */
export const SessionStatus = () => {
	const { agentBar, status: texts } = useAppTexts();
	const pane = useAtomValue(activePaneAtom);
	const session =
		useAtomValue(agentSessionsAtom)[pane?.agent?.id ?? pane?.id ?? ''];

	const profile = useAtomValue(configOf('providers'))?.providers.find(
		(known) => known.id === (pane?.agent?.providerId ?? CLAUDE),
	);

	if (!session?.model && !session?.effort) return null;

	// as the person chose it: a tool names `claude-sonnet-5-6` what is `sonnet`
	const model =
		modelOf(liveControls(profile)?.models ?? [], session.model) ??
		session.model;
	const effort = agentBar.efforts[session.effort] ?? session.effort;
	const said = [nameOf(model), effort].filter(Boolean).join(' · ');

	return (
		<span
			className={styles.item}
			data-priority='low'
			data-session-status
			title={texts.sessionHint}
		>
			{model && <ModelMark model={model} />}
			<span>{said}</span>
		</span>
	);
};
