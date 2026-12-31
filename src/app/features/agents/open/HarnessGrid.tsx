import { Button } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type Harness } from '../../../ipc/ipc.model.ts';
import { showMenu } from '../../menus/menu.model.ts';
import { isTabColor } from '../../workspace/tabs.model.ts';
import { colorProps } from '../../workspace/tabs/tab-color.model.ts';
import { canOpenAgentAtom } from '../agents.store.ts';
import { useHarnessMenu } from '../harness-menu.hook.tsx';
import { HarnessMark } from '../HarnessMark.tsx';
import { AgentCard } from './AgentCard.tsx';
import { type OpenAgent } from './open-agents.model.ts';
import styles from './OpenAgents.module.css';

export interface HarnessGridProps {
	agents: readonly OpenAgent[];
	harnesses: readonly Harness[];
	/** Closes the window: an agent started, or was gone to. */
	onClose: () => void;
	/** Goes to all there is of a harness. */
	onSee: (harness: Harness) => void;
	onStart: (harness: Harness) => void;
}

/**
 * Every harness with its agents in it, and the ones that are in none at the end.
 *
 * @param props - harness grid props
 *
 * @returns harness grid
 */
export const HarnessGrid = ({
	agents,
	harnesses,
	onClose,
	onSee,
	onStart,
}: HarnessGridProps) => {
	const texts = useAppTexts().agents;
	const canOpen = useAtomValue(canOpenAgentAtom);
	const menu = useHarnessMenu(onClose);
	const others = agents.filter(({ harness }) => !harness);
	const rowsOf = (some: readonly OpenAgent[]) =>
		some.length > 0 && (
			<ul className={styles.rows}>
				{some.map((agent) => (
					<AgentCard
						agent={agent}
						isRow
						key={agent.pane.id}
						onGo={onClose}
					/>
				))}
			</ul>
		);

	return (
		<ul className={styles.grid}>
			{harnesses.map((harness) => {
				const own = agents.filter(
					(agent) => agent.harness?.id === harness.id,
				);

				return (
					<li
						className={styles.harness}
						data-harness-card={harness.id}
						key={harness.id}
						onContextMenu={(event) => {
							// an agent of it has a menu of its own
							if (!event.defaultPrevented)
								showMenu(event, menu(harness), {
									label: harness.name,
								});
						}}
						{...colorProps(
							isTabColor(harness.color)
								? harness.color
								: undefined,
						)}
					>
						<header>
							<button
								className={styles.see}
								onClick={() => onSee(harness)}
								type='button'
							>
								<HarnessMark harness={harness} size={32} />
								<span className={styles.text}>
									<span className={styles.name}>
										{harness.name}
									</span>
									<span className={styles.facts}>
										<span>
											{own.length > 0
												? texts.openCount(own.length)
												: texts.noAgents}
										</span>
									</span>
								</span>
							</button>
							<Button
								aria-label={texts.startOf(harness.name)}
								disabled={!canOpen}
								icon='play'
								onClick={() => onStart(harness)}
								size='sm'
								variant='outlined'
							>
								{texts.start}
							</Button>
						</header>
						{rowsOf(own)}
					</li>
				);
			})}
			{others.length > 0 && (
				<li className={styles.harness}>
					<h4 className={styles.others}>{texts.outside}</h4>
					{rowsOf(others)}
				</li>
			)}
		</ul>
	);
};
