import { Button, Spinner } from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { WaitingAsks } from '../claude/asks/Asks.tsx';
import { settingsOpenAtom } from '../settings/settings-draft.store.ts';
import { settingsSectionAtom } from '../shortcuts/actions.hook.ts';
import { catalogLoadingAtom, loadCatalogAtom } from './agents.store.ts';
import { openAgentsBoardAtom } from './board/agents-board.store.ts';
import { HarnessesSection } from './HarnessesSection.tsx';
import { AgentGroups } from './open/AgentGroups.tsx';
import { agentsViewAtom, openAgentsAtom } from './open/open-agents.store.ts';
import styles from './AgentsPanel.module.css';
import tools from '../tool-order/tools.module.css';

/**
 * The agents panel: the agents that are open, by what they need of the person, and the
 * harnesses a new one can start from; or each harness with its agents in it.
 *
 * @returns agents panel
 */
export const AgentsPanel = () => {
	const texts = useAppTexts().agents;
	const agents = useAtomValue(openAgentsAtom);
	const [view, setView] = useAtom(agentsViewAtom);
	const isByHarness = view === 'harness';
	const isLoading = useAtomValue(catalogLoadingAtom);
	const loadCatalog = useSetAtom(loadCatalogAtom);
	const setSettingsOpen = useSetAtom(settingsOpenAtom);
	const setSettingsSection = useSetAtom(settingsSectionAtom);
	const openBoard = useSetAtom(openAgentsBoardAtom);
	const openSettings = () => {
		setSettingsSection('agents');
		setSettingsOpen(true);
	};

	return (
		<aside aria-label={texts.title} className={styles.panel}>
			<header className={styles.head}>
				<h2 className={styles.title}>{texts.title}</h2>
				{isLoading && <Spinner label={texts.loading} size='sm' />}
				<Button
					icon='plus'
					onClick={() => openBoard()}
					size='sm'
					variant='outlined'
				>
					{texts.newAgent}
				</Button>
				<Button
					aria-pressed={isByHarness}
					className={tools.tool}
					icon='list-tree'
					iconOnly
					onClick={() => setView(isByHarness ? 'state' : 'harness')}
					size='sm'
					title={isByHarness ? texts.toState : texts.toHarness}
					variant='ghost'
				>
					{texts.byHarness}
				</Button>
				<Button
					className={tools.tool}
					disabled={isLoading}
					icon='refresh'
					iconOnly
					onClick={() => void loadCatalog()}
					size='sm'
					variant='ghost'
				>
					{texts.refresh}
				</Button>
				<Button
					className={tools.tool}
					icon='settings'
					iconOnly
					onClick={openSettings}
					size='sm'
					variant='ghost'
				>
					{texts.settings}
				</Button>
			</header>

			<WaitingAsks
				except={
					isByHarness
						? undefined
						: new Set(agents.map(({ pane }) => pane.id))
				}
			/>

			{!isByHarness && (
				<section aria-label={texts.running} className={styles.section}>
					{agents.length === 0 ? (
						<>
							<h3 className={styles.heading}>{texts.running}</h3>
							<p className={styles.hint}>{texts.emptyHint}</p>
						</>
					) : (
						<AgentGroups agents={agents} />
					)}
				</section>
			)}

			<HarnessesSection isGrouped={isByHarness} />
		</aside>
	);
};
