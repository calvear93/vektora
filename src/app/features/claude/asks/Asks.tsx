import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { tabTitle } from '../../workspace/tabs.model.ts';
import { workspaceAtom } from '../../workspace/workspace.store.ts';
import { isProposal } from '../editor/editor.model.ts';
import { configOf } from '../../../store/config.store.ts';
import { choicesAtom, sessionListsAtom } from '../../terminal/choice.store.ts';
import { AskCard, AskRow } from './AskCard.tsx';
import { ChoiceCard } from './ChoiceCard.tsx';
import { ResumeCard } from './ResumeCard.tsx';
import { useGoToAsk } from './asks.hook.ts';
import { asksAtom, foldedAsksAtom, windowAsksAtom } from './asks.store.ts';
import styles from './Asks.module.css';

/**
 * What waits in a terminal: the card of the oldest, which is the one its screen shows
 * too. The rest come after it.
 *
 * @param props - the pane of the terminal
 *
 * @returns the card; nothing when nothing waits
 */
export const PaneAsks = ({ paneId }: { paneId: string }) => {
	// an edit on show among the differences has a pane of its own
	const asks = useAtomValue(asksAtom).filter(
		(ask) => ask.paneId === paneId && !isProposal(ask),
	);
	const folded = useAtomValue(foldedAsksAtom);
	// one that was left for the terminal does not hide the next
	const first = asks.find(({ id }) => !folded.has(id)) ?? asks[0];
	// what Claude asks and told no hook of: only its screen says so
	const choice = useAtomValue(choicesAtom)[paneId];
	const sessions = useAtomValue(sessionListsAtom)[paneId];
	const isTold = useAtomValue(windowAsksAtom).some(
		(ask) => ask.paneId === paneId,
	);
	const integration = useAtomValue(configOf('agents'))?.agents.integration;
	const hasCards = Boolean(integration?.enabled && integration.cards);

	if (first)
		return (
			<div className={styles.place} data-asks-of={paneId}>
				<AskCard ask={first} count={asks.length} key={first.id} />
			</div>
		);

	if (sessions && hasCards)
		return <ResumeCard key={paneId} list={sessions} paneId={paneId} />;

	return (
		choice &&
		!isTold &&
		hasCards && (
			<ChoiceCard
				choice={choice}
				key={JSON.stringify(choice)}
				paneId={paneId}
			/>
		)
	);
};

/**
 * Everything Claude waits for in this window, over the agents that run.
 *
 * @param props - waiting asks props
 * @param props.except - the terminals whose asks are shown elsewhere
 *
 * @returns the list; nothing when nobody waits
 */
export const WaitingAsks = ({ except }: { except?: ReadonlySet<string> }) => {
	const texts = useAppTexts().asks;
	const asks = useAtomValue(asksAtom).filter(
		({ paneId }) => !except?.has(paneId),
	);
	const { tabs } = useAtomValue(workspaceAtom);
	const goToAsk = useGoToAsk();

	if (asks.length === 0) return null;

	return (
		<section aria-label={texts.waiting} className={styles.waiting}>
			<h3>{texts.waiting}</h3>
			{asks.map((ask) => {
				const tab = tabs.find(({ panes }) =>
					panes.some(({ id }) => id === ask.paneId),
				);

				return (
					<AskRow
						ask={ask}
						from={tab && tabTitle(tab)}
						key={ask.id}
						onOpen={() => goToAsk(ask)}
					/>
				);
			})}
		</section>
	);
};
