import { Button } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import {
	type CloseQuestion,
	type ClosingTab,
	closingTabs,
} from './close-guard.model.ts';
import { folderName, namingPane, tabTitle } from './tabs.model.ts';
import { tabMonogramsAtom } from './tabs/monogram.store.ts';
import { SignBadge } from './tabs/SignBadge.tsx';
import { useTabSign } from './tabs/tab-sign.hook.ts';
import { TabMark } from './tabs/TabMark.tsx';
import { tabsLayoutAtom, workspaceAtom } from './workspace.store.ts';
import styles from './ClosingTabs.module.css';

/** What closing it does to a tab: the worst of it. */
const fateOf = ({ running, unsaved }: ClosingTab) =>
	unsaved.length > 0 ? 'lost' : running.length > 0 ? 'ends' : 'none';

interface RowProps {
	row: ClosingTab;
	onGo: (paneId: string) => void;
}

const Row = ({ onGo, row: { paneId, running, tab, unsaved } }: RowProps) => {
	const texts = useAppTexts().closing;
	const sign = useTabSign(tab);
	const title = tabTitle(tab);
	const pane = namingPane(tab);
	const folder = folderName(pane.cwd ?? pane.launch.cwd);
	const isRail = useAtomValue(tabsLayoutAtom) === 'rail';
	// where the tabs are icons, the letters of one are what tells it from others alike
	const letters = useAtomValue(tabMonogramsAtom).get(tab.id)?.letters;
	const detail = [folder !== title && folder, isRail && letters]
		.filter(Boolean)
		.join(' · ');

	return (
		<li className={styles.row} data-closing-tab={tab.id}>
			<span className={styles.mark}>
				<TabMark tab={tab} />
				{sign && <SignBadge sign={sign} />}
			</span>
			<span className={styles.what}>
				<span className={styles.name} title={title}>
					{title}
					{detail && <span className={styles.folder}>{detail}</span>}
				</span>
				{unsaved.length > 0 && (
					<span className={styles.fate} data-unsaved>
						{texts.unsaved}
						{tab.panes.length > 1 &&
							`: ${unsaved.map((one) => one.title).join(', ')}`}
					</span>
				)}
				{running.length > 0 && (
					<span className={styles.fate}>
						{texts.running(
							running.map((one) => one.title).join(', '),
						)}
					</span>
				)}
			</span>
			<Button
				aria-label={texts.goTo(title)}
				onClick={() => onGo(paneId)}
				size='sm'
				variant='ghost'
			>
				{texts.go}
			</Button>
		</li>
	);
};

export interface ClosingTabsProps {
	question: CloseQuestion;
	/** Goes to a pane of one of them: nothing is closed. */
	onGo: (paneId: string) => void;
}

/**
 * What a question about closing is about: each tab that would close, by its icon, its name
 * and its folder, what is lost with it, and a way to go and look at it first.
 *
 * @param props - closing tabs props
 *
 * @returns closing tabs
 */
export const ClosingTabs = ({ onGo, question }: ClosingTabsProps) => {
	const texts = useAppTexts().closing;
	const rows = closingTabs(question, useAtomValue(workspaceAtom).tabs);
	const isLosing = rows.some(({ unsaved }) => unsaved.length > 0);
	const isEnding = rows.some(({ running }) => running.length > 0);
	const groups = [
		{
			name: texts.unsaved,
			of: rows.filter((row) => fateOf(row) === 'lost'),
		},
		{
			name: texts.runningGroup,
			of: rows.filter((row) => fateOf(row) === 'ends'),
		},
		{
			name: texts.calmGroup,
			of: rows.filter((row) => fateOf(row) === 'none'),
		},
	].filter(({ of }) => of.length > 0);

	return (
		<>
			<p className={styles.text}>
				{[
					question.kind === 'window' && texts.openTabs(rows.length),
					isLosing && texts.lost,
					isEnding && texts.ends,
					!isLosing && !isEnding && texts.openAgain,
				]
					.filter(Boolean)
					.join(' ')}
			</p>
			<div className={styles.list}>
				{groups.map(({ name, of }) => (
					<section aria-label={name} key={name}>
						{/* one alone says nothing the text has not said */}
						{groups.length > 1 && <h3>{name}</h3>}
						<ul>
							{of.map((row) => (
								<Row key={row.tab.id} onGo={onGo} row={row} />
							))}
						</ul>
					</section>
				))}
			</div>
		</>
	);
};
