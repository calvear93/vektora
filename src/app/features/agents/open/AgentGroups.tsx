import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { AgentCard } from './AgentCard.tsx';
import { agentGroups, type OpenAgent } from './open-agents.model.ts';
import styles from './OpenAgents.module.css';

/**
 * The agents that are open, by what they need of the person.
 *
 * @param props - agent groups props
 * @param props.agents - the agents
 *
 * @returns agent groups
 */
export const AgentGroups = ({ agents }: { agents: readonly OpenAgent[] }) => {
	const texts = useAppTexts().agents;

	return (
		<div className={styles.groups}>
			{agentGroups(agents).map((group) => (
				<section
					className={styles.group}
					data-group={group.id}
					key={group.id}
				>
					<h4>
						{texts.groups[group.id]}
						<span>{group.agents.length}</span>
					</h4>
					<ul className={styles.cards}>
						{group.agents.map((agent) => (
							<AgentCard agent={agent} key={agent.pane.id} />
						))}
					</ul>
				</section>
			))}
		</div>
	);
};
