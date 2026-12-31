import {
	Button,
	formatNumber,
	formatRelative,
	Icon,
	Popover,
	Progress,
	useLocale,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import {
	activeProviderAtom,
	agentPanesAtom,
} from '../../features/agents/agents.store.ts';
import { AccountMark } from '../../features/claude/accounts/AccountMark.tsx';
import { currentAccountAtom } from '../../features/claude/accounts/accounts.store.ts';
import {
	currentLimits,
	limitName,
	SESSION_LIMIT,
	timeLeft,
	usageTone,
} from '../../features/usage/usage.model.ts';
import {
	currentUsageAtom,
	openUsageDetailAtom,
	refreshUsageAtom,
	sessionUsageAtom,
	usageAskAtom,
} from '../../features/usage/usage.store.ts';
import { useUsageRefresh } from '../../features/usage/usage-refresh.hook.ts';
import { focusPaneAtom } from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { Ring } from './marks.tsx';
import styles from './StatusBar.module.css';

/** How often what is left of a limit is looked at again, in milliseconds. */
const CLOCK = 60_000;

/** For how long what Claude said is still what it would say, in milliseconds. */
const FRESH = 30_000;

/**
 * How much of the subscription is used: the share of the session, at hand. Pressed,
 * it lists every limit the tool tells of, when each starts again, and the model and
 * the context of the agents that are open.
 *
 * @returns usage button
 */
export const UsageButton = () => {
	const texts = useAppTexts().usage;
	const { locale } = useLocale();
	const known = useAtomValue(currentUsageAtom);
	const account = useAtomValue(currentAccountAtom);
	const sessions = useAtomValue(sessionUsageAtom);
	const agents = useAtomValue(agentPanesAtom);
	const provider = useAtomValue(activeProviderAtom);
	const asking = useAtomValue(usageAskAtom);
	const refresh = useSetAtom(refreshUsageAtom);
	const openDetail = useSetAtom(openUsageDetailAtom);
	const focusPane = useSetAtom(focusPaneAtom);
	const [isOpen, setOpen] = useState(false);
	const [now, setNow] = useState(() => Date.now());

	useUsageRefresh();

	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), CLOCK);

		return () => clearInterval(timer);
	}, []);

	const askNow = (isAsked = true) => {
		void refresh(isAsked).then(() => setNow(Date.now()));
	};
	const limits = currentLimits(known.limits, now);
	const session = limits.find(({ id }) => id === SESSION_LIMIT);
	const percentOf = (percent: number) =>
		`${formatNumber(Math.round(percent), locale)}%`;
	const said = session
		? texts.sessionShare(percentOf(session.percent))
		: texts.title;
	const leftOf = (at: number) => {
		const { count, unit } = timeLeft(at, now);

		return new Intl.RelativeTimeFormat(locale).format(count, unit);
	};
	const nameOf = (id: string) => {
		const name = limitName(id);

		if (name.kind === 'session') return texts.session;
		if (name.kind === 'other') return name.name;

		return name.model ? texts.weekOf(name.model) : texts.week;
	};
	const running = agents.flatMap((pane) => {
		const usage = sessions[pane.agent?.id ?? ''];

		return usage && pane.exitCode === undefined ? [{ pane, usage }] : [];
	});

	return (
		<Popover
			align='end'
			className={styles.wide}
			label={texts.title}
			onOpenChange={(open) => {
				if (open) {
					setNow(Date.now());
					// what is looked at is as it is now, unless it was just asked
					if (Date.now() - known.at > FRESH) askNow(false);
				}
				setOpen(open);
			}}
			open={isOpen}
			renderTrigger={(props) => (
				<button
					{...props}
					aria-label={said}
					className={styles.item}
					data-ring='session'
					data-usage={session && usageTone(session.percent)}
					title={session ? `${said}. ${texts.hint}` : texts.hint}
					type='button'
				>
					{session ? (
						<Ring percent={session.percent} />
					) : (
						<Icon name='gauge' size='sm' />
					)}
					<AccountMark id={account} />
					<span>
						{session ? percentOf(session.percent) : texts.title}
					</span>
				</button>
			)}
		>
			<div className={styles.panel}>
				<header className={styles.panelHead}>
					<h2 className={styles.panelTitle}>{texts.title}</h2>
					<AccountMark id={account} isNamed />
					{limits.length > 0 && (
						<span className={styles.rowHint}>
							{texts.told(
								formatRelative(
									known.at,
									Math.max(now, known.at),
									locale,
								),
							)}
						</span>
					)}
					<Button
						disabled={!provider}
						icon='refresh'
						iconOnly
						loading={asking === 'asking'}
						onClick={() => askNow()}
						size='sm'
						title={texts.refresh}
						variant='ghost'
					>
						{texts.refresh}
					</Button>
				</header>
				{limits.length === 0 && (
					<p className={styles.empty}>{texts.empty}</p>
				)}
				{limits.map(({ id, percent, resetsAt }) => (
					<div className={styles.limit} key={id}>
						<Progress
							label={nameOf(id)}
							tone={usageTone(percent)}
							value={percent}
						/>
						{resetsAt > 0 && (
							<span className={styles.note}>
								{texts.resets(
									leftOf(resetsAt * 1000),
									new Intl.DateTimeFormat(locale, {
										hour: 'numeric',
										minute: '2-digit',
										weekday: 'short',
									}).format(resetsAt * 1000),
								)}
							</span>
						)}
					</div>
				))}
				{running.length > 0 && (
					<table className={styles.table}>
						<thead>
							<tr>
								<th scope='col'>{texts.agent}</th>
								<th scope='col'>{texts.model}</th>
								<th scope='col'>{texts.context}</th>
							</tr>
						</thead>
						<tbody>
							{running.map(({ pane, usage }) => (
								<tr key={pane.id}>
									<th scope='row'>
										<button
											className={styles.link}
											onClick={() => {
												focusPane(pane.id);
												setOpen(false);
											}}
											type='button'
										>
											<Icon name='bot' size='sm' />
											<span className={styles.rowText}>
												{pane.title}
											</span>
										</button>
									</th>
									<td>{usage.model || '–'}</td>
									<td>
										{usage.context === null
											? '–'
											: percentOf(usage.context)}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				)}
				<p className={styles.note}>
					{asking === 'silent' ? texts.silent : texts.note}
				</p>
				<Button
					disabled={!provider}
					icon='terminal'
					onClick={() => {
						openDetail(texts.title);
						setOpen(false);
					}}
					size='sm'
					variant='outlined'
				>
					{texts.detail}
				</Button>
			</div>
		</Popover>
	);
};
