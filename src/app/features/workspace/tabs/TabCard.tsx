import { Button, Icon, useLocale } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { configOf } from '../../../store/config.store.ts';
import { harnessOfPane } from '../../agents/agent-look.hook.ts';
import { agentStatus } from '../../agents/agents.model.ts';
import {
	agentActivityAtom,
	agentDetailAtom,
	agentSessionsAtom,
	agentSinceAtom,
	agentWorkersAtom,
	harnessesAtom,
} from '../../agents/agents.store.ts';
import { AgentAvatar } from '../../agents/avatar/AgentAvatar.tsx';
import { roleFor } from '../../agents/avatar/avatar.model.ts';
import { type AlertKind } from '../../agents/attention/attention.model.ts';
import { AskRow } from '../../claude/asks/AskCard.tsx';
import { useGoToAsk } from '../../claude/asks/asks.hook.ts';
import { AccountMark } from '../../claude/accounts/AccountMark.tsx';
import { asksAtom } from '../../claude/asks/asks.store.ts';
import { readGitStatus } from '../../git/git-status.ts';
import { type GitStatus } from '../../git/git.model.ts';
import { elapsed } from '../../notifications/notifications.model.ts';
import { noticesAtom } from '../../notifications/notifications.store.ts';
import { sessionUsageAtom } from '../../usage/usage.store.ts';
import { namingPane, type Tab, tabFacts, tabTitle } from '../tabs.model.ts';
import { SessionFacts } from './SessionFacts.tsx';
import { TabMeters } from './TabMeters.tsx';
import styles from './tabs.module.css';

export interface TabCardProps {
	/** Whether it is the one on show: there is nowhere to go then. */
	isActive: boolean;
	tab: Tab;
	/** Why the tab wants the person, while it does. */
	wanted?: AlertKind;
	onClose: () => void;
	onGo: () => void;
}

/**
 * What is known of a tab, shown when the pointer rests on it: what each of its panes
 * runs and where, how it is doing, the branch of its folder, and for an agent what
 * its session runs with.
 *
 * @param props - the tab
 *
 * @returns tab card
 */
export const TabCard = ({
	isActive,
	onClose,
	onGo,
	tab,
	wanted,
}: TabCardProps) => {
	const texts = useAppTexts();
	const { tabCard: t } = texts;
	const config = useAtomValue(configOf('providers', 'shells'));
	const activity = useAtomValue(agentActivityAtom);
	const details = useAtomValue(agentDetailAtom);
	const sessions = useAtomValue(agentSessionsAtom);
	const workers = useAtomValue(agentWorkersAtom);
	const harnesses = useAtomValue(harnessesAtom);
	const facts = tabFacts(tab);
	const folder = namingPane(tab).cwd ?? namingPane(tab).launch.cwd;
	const since = useAtomValue(agentSinceAtom);
	const usage = useAtomValue(sessionUsageAtom);
	const notice = useAtomValue(noticesAtom).find(
		({ paneId, tabId }) =>
			tabId === tab.id || tab.panes.some(({ id }) => id === paneId),
	);
	const { locale } = useLocale();
	const asks = useAtomValue(asksAtom).filter(({ paneId }) =>
		tab.panes.some(({ id }) => id === paneId),
	);
	const goToAsk = useGoToAsk();
	const [now, setNow] = useState(() => Date.now());
	const [git, setGit] = useState<GitStatus | null>(null);

	// read when the card opens: a card is looked at for a moment
	useEffect(() => {
		let isCurrent = true;

		if (folder)
			void readGitStatus(folder, { maxAge: 5000 })
				.then((status) => {
					if (isCurrent) setGit(status);
				})
				.catch(() => undefined);

		return () => {
			isCurrent = false;
		};
	}, [folder]);

	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);

		return () => clearInterval(timer);
	}, []);

	/** How long ago something was: `5 min`. */
	const lapse = (at: number) => {
		const [amount, unit] = elapsed(at, now);

		return new Intl.NumberFormat(locale, {
			style: 'unit',
			unit,
			unitDisplay: unit === 'day' ? 'long' : 'short',
		}).format(-amount);
	};

	return (
		<div className={styles.card} data-tab-card={tab.id}>
			<strong className={styles.cardTitle}>{tabTitle(tab)}</strong>
			{wanted && (
				<span className={styles.cardWanted} data-kind={wanted}>
					{texts.attention.short[wanted]}
				</span>
			)}
			{asks.map((ask) => (
				<AskRow ask={ask} key={ask.id} onOpen={() => goToAsk(ask)} />
			))}
			{facts.map((fact) => {
				const pane = tab.panes.find(({ id }) => id === fact.paneId);
				const agent = pane?.agent;
				// Claude opened by hand tells of itself by its pane
				const teller = agent?.id ?? fact.paneId;
				const session = sessions[teller];
				const status =
					pane && (agent || activity[teller])
						? agentStatus(pane, activity)
						: null;
				const said = details[teller];
				const from = since[teller];
				const told = agent && usage[agent.id];
				const model =
					told?.model || session?.model || session?.savedModel;
				const runs = agent
					? [
							harnessOfPane(harnesses, pane)?.name,
							config?.providers.find(
								({ id }) => id === agent.providerId,
							)?.label,
						]
							.filter(Boolean)
							.join(' · ')
					: (config?.shells.find(({ id }) => id === pane?.profileId)
							?.label ?? fact.command);

				return (
					<dl className={styles.cardFacts} key={fact.paneId}>
						{facts.length > 1 && (
							<div className={styles.cardPane}>{fact.title}</div>
						)}
						<div>
							<dt>{t.kinds[fact.kind]}</dt>
							<dd>{runs || fact.title}</dd>
						</div>
						{pane?.launch.accountId && (
							<div>
								<dt>{texts.accounts.account}</dt>
								<dd>
									<AccountMark
										id={pane.launch.accountId}
										isNamed
									/>
								</dd>
							</div>
						)}
						{fact.folder && (
							<div>
								<dt>
									{fact.kind === 'document'
										? t.path
										: t.folder}
								</dt>
								<dd className={styles.cardPath}>
									{fact.folder}
								</dd>
							</div>
						)}
						{/* a file is not running: there is nothing to say of it */}
						{fact.kind !== 'document' && (
							<div>
								<dt>{t.state}</dt>
								<dd>
									{status
										? texts.agents.status[status]
										: fact.isEnded
											? t.ended(fact.exitCode)
											: t.running}
									{said && status === 'waiting'
										? `: ${said}`
										: ''}
									{status && from
										? `, ${t.since(lapse(from))}`
										: ''}
								</dd>
							</div>
						)}
						{Boolean(workers[teller]?.length) && (
							<div>
								<dt>{t.workers}</dt>
								<dd className={styles.cardWorkers}>
									{workers[teller]?.map(
										({ id, kind, text }) => (
											<span key={id}>
												<AgentAvatar
													figure={roleFor(kind)}
													mood='working'
													size={20}
												/>
												{text || kind}
											</span>
										),
									)}
								</dd>
							</div>
						)}
						{told && typeof told.context === 'number' && (
							<div>
								<dt>{t.context}</dt>
								<dd className={styles.cardContext}>
									<span
										aria-hidden
										className={styles.cardGauge}
										data-high={
											told.context >= 80 || undefined
										}
									>
										<i
											style={{
												inlineSize: `${Math.min(100, told.context)}%`,
											}}
										/>
									</span>
									{t.contextUsed(Math.round(told.context))}
								</dd>
							</div>
						)}
						{told?.session && (
							<div>
								<dt>{t.session}</dt>
								<dd>{told.session}</dd>
							</div>
						)}
						{(model || session?.effort) && (
							<div>
								<dt>{t.model}</dt>
								<dd>
									{[model, session?.effort, session?.mode]
										.filter(Boolean)
										.join(' · ')}
								</dd>
							</div>
						)}
						{told && <SessionFacts told={told} />}
					</dl>
				);
			})}
			{tab.panes.some(({ exitCode }) => exitCode === undefined) && (
				<TabMeters panes={tab.panes} />
			)}
			{git?.branch && (
				<span className={styles.cardBranch}>
					<Icon name='git-branch' />
					{git.branch}
					{git.files.length > 0 &&
						` · ${t.changes(git.files.length)}`}
				</span>
			)}
			{notice && (
				<p className={styles.cardNotice} data-tone={notice.tone}>
					<span>{t.notice}</span>
					<time dateTime={new Date(notice.at).toISOString()}>
						{lapse(notice.at)}
					</time>
					<strong>{notice.title}</strong>
					{notice.body && <span data-body>{notice.body}</span>}
				</p>
			)}
			<div className={styles.cardActions}>
				{!isActive && (
					<Button
						icon='arrow-right'
						onClick={onGo}
						size='sm'
						variant='outlined'
					>
						{t.go}
					</Button>
				)}
				<Button
					icon='close'
					onClick={onClose}
					size='sm'
					variant='ghost'
				>
					{t.close}
				</Button>
			</div>
		</div>
	);
};
