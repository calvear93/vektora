import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { agentStatus } from '../../agents/agents.model.ts';
import { agentActivityAtom } from '../../agents/agents.store.ts';
import { attentionAtom } from '../../agents/attention/attention.store.ts';
import { LookMark } from '../../look/LookMark.tsx';
import { giveKeyboard } from '../../terminal/terminal-focus.ts';
import {
	folderName,
	namingPane,
	type Tab,
	type TabGroup,
	tabTitle,
} from '../tabs.model.ts';
import { focusTabAtom, workspaceAtom } from '../workspace.store.ts';
import { colorProps } from './tab-color.model.ts';
import { TabMark } from './TabMark.tsx';
import { TabMeters } from './TabMeters.tsx';
import styles from './tabs.module.css';

/** What a tab is at, in a word: why it wants the person, or what its agent does. */
const useTabState = () => {
	const texts = useAppTexts();
	const activity = useAtomValue(agentActivityAtom);
	const marked = useAtomValue(attentionAtom);

	return (tab: Tab) => {
		const wanted = marked[tab.id];
		const pane = namingPane(tab);

		if (wanted)
			return { kind: wanted, text: texts.attention.short[wanted] };
		if (pane.agent)
			return {
				kind: undefined,
				text: texts.agents.status[agentStatus(pane, activity)],
			};

		return {
			kind: undefined,
			text: folderName(pane.cwd ?? pane.launch.cwd),
		};
	};
};

/**
 * What is known of a group, shown when the pointer rests on it: its tabs and what each
 * is at, how many wait for the person, and what all of them take together.
 *
 * @param props - group card props
 * @param props.group - the group
 *
 * @returns group card
 */
export const GroupCard = ({ group }: { group: TabGroup }) => {
	const texts = useAppTexts().tabs;
	const tabs = useAtomValue(workspaceAtom).tabs.filter(
		({ groupId }) => groupId === group.id,
	);
	const focusTab = useSetAtom(focusTabAtom);
	const stateOf = useTabState();
	const states = new Map(tabs.map((tab) => [tab.id, stateOf(tab)]));
	const waiting = [...states.values()].filter(
		({ kind }) => kind === 'waiting',
	).length;
	const panes = tabs.flatMap((tab) => tab.panes);

	return (
		<div
			className={styles.card}
			data-group-card={group.id}
			{...colorProps(group.color)}
		>
			<strong className={styles.groupTitle}>
				{group.icon ? (
					<LookMark icon={group.icon} />
				) : (
					<span
						className={styles.swatch}
						{...colorProps(group.color)}
					/>
				)}
				{group.name}
				<small>{texts.tabCount(tabs.length)}</small>
			</strong>
			{waiting > 0 && (
				<span className={styles.cardWanted} data-kind='waiting'>
					{texts.waitingCount(waiting)}
				</span>
			)}
			<ul className={styles.groupTabs}>
				{tabs.map((tab) => {
					const state = states.get(tab.id);

					return (
						<li key={tab.id}>
							<button
								onClick={() => {
									focusTab(tab.id);
									giveKeyboard(tab.activePaneId);
								}}
								type='button'
							>
								<span
									className={styles.groupTabMark}
									{...colorProps(tab.color ?? group.color)}
								>
									<TabMark tab={tab} />
								</span>
								<span>{tabTitle(tab)}</span>
								<small data-kind={state?.kind}>
									{state?.text}
								</small>
							</button>
						</li>
					);
				})}
			</ul>
			{panes.some(
				({ exitCode, kind }) =>
					exitCode === undefined &&
					(kind === 'terminal' || kind === 'agent'),
			) && <TabMeters panes={panes} />}
		</div>
	);
};
