import { errorWords } from '../../ipc/error-words.ts';
import { Button, EmptyState, Icon, toast } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { useSortable } from '../sortable/sortable.hook.ts';
import {
	activeProviderAtom,
	addHarnessFolderAtom,
	agentPanesAtom,
	orderedHarnessesAtom,
	orderPinsAtom,
	providersAtom,
	shownPinsAtom,
} from './agents.store.ts';
import { openAgentsBoardAtom } from './board/agents-board.store.ts';
import { filterHarnesses, runningOf } from './harness-list.model.ts';
import { HarnessRow } from './HarnessRow.tsx';
import { AgentCard } from './open/AgentCard.tsx';
import { openAgentsAtom } from './open/open-agents.store.ts';
import styles from './AgentsPanel.module.css';
import open from './open/OpenAgents.module.css';

/** How many harnesses are at hand; the rest, and all there is of each, in the board. */
const AT_HAND = 6;

export interface HarnessesSectionProps {
	/** Each one has its agents in it, and the ones that have any are all here. */
	isGrouped?: boolean;
}

/**
 * The harnesses at hand: the pinned ones and the last that were used, to start an agent
 * in one press. The window of the agents has them all.
 *
 * @param props - harnesses section props
 *
 * @returns harnesses section
 */
export const HarnessesSection = ({
	isGrouped = false,
}: HarnessesSectionProps) => {
	const texts = useAppTexts().agents;
	const harnesses = useAtomValue(orderedHarnessesAtom);
	const providers = useAtomValue(providersAtom) ?? [];
	const provider = useAtomValue(activeProviderAtom);
	const running = runningOf(useAtomValue(agentPanesAtom));
	const addFolder = useSetAtom(addHarnessFolderAtom);
	const orderPins = useSetAtom(orderPinsAtom);
	const openBoard = useSetAtom(openAgentsBoardAtom);
	const pins = useSortable(
		useAtomValue(shownPinsAtom),
		(ids) => void orderPins(ids),
	);
	const all = filterHarnesses(harnesses ?? [], {
		filter: 'all',
		pinned: pins.order,
		running,
		search: '',
	});
	// every pinned one is at hand, however many they are
	const agents = useAtomValue(openAgentsAtom);
	const others = agents.filter(({ harness }) => !harness);
	const shown = all.filter(
		({ id }, index) =>
			index < Math.max(AT_HAND, pins.order.length) ||
			(isGrouped && agents.some(({ harness }) => harness?.id === id)),
	);

	return (
		<section aria-label={texts.harnesses} className={styles.section}>
			{shown.length > 0 && (
				<div className={styles.head}>
					<h3 className={styles.heading}>
						{isGrouped ? texts.harnesses : texts.atHand}
					</h3>
					<Button
						onClick={() => openBoard()}
						size='sm'
						variant='ghost'
					>
						{texts.seeAll(all.length)}
					</Button>
				</div>
			)}
			{harnesses !== null && providers.length > 0 && !provider && (
				<p className={styles.warning}>
					<Icon name='alert-triangle' size='sm' />
					{texts.noProvider}
				</p>
			)}
			{harnesses?.length === 0 && (
				<EmptyState
					action={
						<Button
							onClick={() =>
								// the dialog of the system; a folder it
								// would not take is said
								void addFolder().catch((error: unknown) =>
									toast(errorWords(error), {
										tone: 'danger',
									}),
								)
							}
							size='sm'
						>
							{texts.addFolder}
						</Button>
					}
					compact
					headingLevel={4}
					icon='folder'
					title={texts.noHarnesses}
				>
					{texts.noHarnessesHint}
				</EmptyState>
			)}
			{shown.length > 0 && (
				<ul
					className={styles.harnesses}
					data-grouped={isGrouped || undefined}
					{...pins.column}
				>
					{shown.map((harness) => (
						<HarnessRow
							harness={harness}
							key={harness.id}
							running={running.get(harness.id) ?? 0}
							sortable={
								pins.order.length > 1 &&
								pins.order.includes(harness.id)
									? pins
									: undefined
							}
						>
							{isGrouped &&
								agents
									.filter(
										(agent) =>
											agent.harness?.id === harness.id,
									)
									.map((agent) => (
										<AgentCard
											agent={agent}
											isRow
											key={agent.pane.id}
										/>
									))}
						</HarnessRow>
					))}
				</ul>
			)}
			{isGrouped && others.length > 0 && (
				<div className={styles.harness}>
					<h3 className={open.others}>{texts.outside}</h3>
					<ul className={open.rows}>
						{others.map((agent) => (
							<AgentCard
								agent={agent}
								isRow
								key={agent.pane.id}
							/>
						))}
					</ul>
				</div>
			)}
		</section>
	);
};
