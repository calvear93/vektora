import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type AgentUsage } from '../../../ipc/ipc.model.ts';
import { useSessionWords } from '../../usage/session-told.hook.ts';
import styles from './tabs.module.css';

/**
 * What the session of an agent told of itself, as rows of the card of its tab.
 *
 * @param props - session facts props
 * @param props.told - what it told
 *
 * @returns its rows
 */
export const SessionFacts = ({
	told: { cost, pullRequest },
}: {
	told: Pick<AgentUsage, 'cost' | 'pullRequest'>;
}) => {
	const texts = useAppTexts().tabCard;
	const words = useSessionWords();

	return (
		<>
			{cost && (
				<div>
					<dt>{texts.cost}</dt>
					<dd>{words.costOf(cost)}</dd>
				</div>
			)}
			{pullRequest && (
				<div>
					<dt>{texts.pullRequest}</dt>
					<dd>
						<button
							className={styles.cardLink}
							onClick={() => words.open(pullRequest)}
							type='button'
						>
							{words.pullRequestOf(pullRequest)}
						</button>
					</dd>
				</div>
			)}
		</>
	);
};
