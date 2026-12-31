import {
	Button,
	EmptyState,
	Tooltip,
	useConfirm,
	useLocale,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { AskCard, AskRow } from '../claude/asks/AskCard.tsx';
import { useGoToAsk } from '../claude/asks/asks.hook.ts';
import { asksAtom } from '../claude/asks/asks.store.ts';
import { toldPanesAtom } from '../agents/agents.store.ts';
import { MoreRow } from '../lists/MoreRow.tsx';
import { settingsOpenAtom } from '../settings/settings-draft.store.ts';
import { settingsSectionAtom } from '../shortcuts/actions.hook.ts';
import { exportsOpenAtom } from '../data/export/exports.store.ts';
import { runsOpenAtom } from '../tasks/tasks.store.ts';
import { useGoToPane } from '../workspace/go-to-pane.hook.ts';
import { tabTitle } from '../workspace/tabs.model.ts';
import { workspaceAtom } from '../workspace/workspace.store.ts';
import { NoticeCard } from './NoticeCard.tsx';
import {
	elapsed,
	isPending,
	type Notice,
	noticeDays,
	noticeRows,
	NOTICES_KEPT,
} from './notifications.model.ts';
import {
	clearNoticesAtom,
	noticesAtom,
	seeNoticesAtom,
} from './notifications.store.ts';
import { quietAtom } from './quiet.store.ts';
import { WorkerNotices } from './WorkerNotices.tsx';
import styles from './Notices.module.css';

/** How many of the ones before are drawn at once, and added as their end comes near. */
const STEP = 40;
const DAY = 86_400_000;

/**
 * What wants the person, in one list: first what Claude waits for, answered right here;
 * then what is new, and what was seen before, by day.
 *
 * @param props - notices panel props
 * @param props.onClose - closes it: the person went to what a notice is about
 *
 * @returns notices panel
 */
export const NoticesPanel = ({ onClose }: { onClose: () => void }) => {
	const texts = useAppTexts().notices;
	const { locale } = useLocale();
	const confirm = useConfirm();
	const asks = useAtomValue(asksAtom);
	const notices = useAtomValue(noticesAtom);
	const told = useAtomValue(toldPanesAtom);
	const { tabs } = useAtomValue(workspaceAtom);
	const [isQuiet, setQuiet] = useAtom(quietAtom);
	const see = useSetAtom(seeNoticesAtom);
	const clear = useSetAtom(clearNoticesAtom);
	const openRuns = useSetAtom(runsOpenAtom);
	const openExports = useSetAtom(exportsOpenAtom);
	const setSettingsSection = useSetAtom(settingsSectionAtom);
	const setSettingsOpen = useSetAtom(settingsOpenAtom);
	const goToPane = useGoToPane();
	const goToAsk = useGoToAsk();
	const [shown, setShown] = useState(STEP);
	// the one that is open to be answered; the first, until another is chosen
	const [openAsk, setOpenAsk] = useState<string | null>();
	// read as the panel opens: a notice does not age while it is looked at
	const [now] = useState(() => Date.now());
	const ago = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
	const hour = new Intl.DateTimeFormat(locale, { timeStyle: 'short' });
	const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long' });
	const today = new Date(now).setHours(0, 0, 0, 0);
	const asking = new Set(asks.map(({ paneId }) => paneId));
	// what an agent waits for is said once: by what it asks
	const news = notices.filter(
		(notice) =>
			isPending(notice) && !(notice.paneId && asking.has(notice.paneId)),
	);
	const seen = notices.filter((notice) => !isPending(notice));
	const current =
		openAsk === undefined || asks.every(({ id }) => id !== openAsk)
			? openAsk === null
				? null
				: asks.at(0)?.id
			: openAsk;

	const dayName = (day: number) => {
		// rounded: a day with a change of hour is not of 24
		const days = Math.round((day - today) / DAY);

		return days >= -1 ? ago.format(days, 'day') : date.format(day);
	};

	/** What opening a notice does: nothing when its tab is gone, and it was seen. */
	const opener = (notice: Notice) => {
		const tab = tabs.find(({ id }) => id === notice.tabId);

		if (
			!tab &&
			!notice.runId &&
			!notice.exportId &&
			!isPending(notice)
		)
			return undefined;

		return () => {
			see(({ id }) => id === notice.id);

			if (tab)
				goToPane(
					tab.panes.find(({ id }) => id === notice.paneId)?.id ??
						tab.activePaneId,
				);
			if (notice.runId) openRuns(true);
			if (notice.exportId) openExports(true);
			if (tab || notice.runId || notice.exportId) onClose();
		};
	};

	const clearHistory = async () => {
		const isSure = await confirm({
			confirmLabel: texts.clear,
			message: texts.clearMessage,
			title: texts.clearTitle,
			tone: 'danger',
		});

		if (isSure) clear();
	};

	const card = (notice: Notice, when: string) => (
		<NoticeCard
			key={notice.id}
			notice={notice}
			onOpen={opener(notice)}
			paneId={told.find(({ id }) => id === notice.paneId)?.id}
			when={when}
		/>
	);

	const rows = (some: readonly Notice[], when: (one: Notice) => string) =>
		noticeRows(some).map(({ notice, workers }) =>
			workers ? (
				<WorkerNotices
					key={notice.id}
					notices={workers}
					onOpen={opener(notice)}
					when={when}
				/>
			) : (
				card(notice, when(notice))
			),
		);

	return (
		<div className={styles.panel}>
			<header className={styles.head}>
				<h2>{texts.title}</h2>
				{news.length > 0 && (
					<Button
						icon='list-checks'
						onClick={() => see()}
						size='sm'
						variant='ghost'
					>
						{texts.seeAll}
					</Button>
				)}
				<Tooltip
					content={isQuiet ? texts.quietOn : texts.quietOff}
					describes={false}
				>
					<Button
						aria-pressed={isQuiet}
						icon={isQuiet ? 'bell-off' : 'bell'}
						iconOnly
						onClick={() => setQuiet(!isQuiet)}
						size='sm'
						variant='ghost'
					>
						{texts.quiet}
					</Button>
				</Tooltip>
				<Button
					icon='settings'
					iconOnly
					onClick={() => {
						onClose();
						setSettingsSection('notifications');
						setSettingsOpen(true);
					}}
					size='sm'
					variant='ghost'
				>
					{texts.settings}
				</Button>
			</header>
			<div className={styles.scroll} data-notice-history=''>
				{asks.length > 0 && (
					<section
						aria-label={texts.waiting}
						className={styles.section}
					>
						<h3>{texts.waiting}</h3>
						{asks.map((ask) => {
							const tab = tabs.find(({ panes }) =>
								panes.some(({ id }) => id === ask.paneId),
							);
							const go = () => {
								onClose();
								goToAsk(ask);
							};

							return ask.id === current ? (
								<div className={styles.ask} key={ask.id}>
									<p className={styles.from}>
										{tab && tabTitle(tab)}
										<Button
											icon='arrow-up-right'
											onClick={go}
											size='sm'
											variant='ghost'
										>
											{texts.goTo}
										</Button>
									</p>
									<AskCard
										ask={ask}
										count={1}
										onFold={() => setOpenAsk(null)}
									/>
								</div>
							) : (
								<AskRow
									ask={ask}
									from={tab && tabTitle(tab)}
									key={ask.id}
									onOpen={() => setOpenAsk(ask.id)}
								/>
							);
						})}
					</section>
				)}
				{news.length > 0 && (
					<section
						aria-label={texts.fresh}
						className={styles.section}
					>
						<h3>{texts.fresh}</h3>
						<ul>
							{rows(news, (notice) =>
								ago.format(...elapsed(notice.at, now)),
							)}
						</ul>
					</section>
				)}
				{asks.length === 0 && news.length === 0 && (
					<EmptyState
						className={styles.none}
						compact={seen.length > 0}
						icon='bell'
						title={texts.none}
					>
						{texts.noneHint}
					</EmptyState>
				)}
				{noticeDays(seen.slice(0, shown)).map((one, place) => (
					<section
						aria-label={dayName(one.day)}
						className={styles.section}
						key={one.day}
					>
						<h3>
							<span className={styles.day}>
								{dayName(one.day)}
							</span>
							{place === 0 && (
								<Button
									onClick={() => void clearHistory()}
									size='sm'
									variant='ghost'
								>
									{texts.clear}
								</Button>
							)}
						</h3>
						<ul>
							{rows(one.notices, (notice) =>
								hour.format(notice.at),
							)}
						</ul>
					</section>
				))}
				{shown < seen.length ? (
					<MoreRow
						count={shown}
						onMore={() => setShown(shown + STEP)}
					/>
				) : (
					notices.length >= NOTICES_KEPT && (
						<p className={styles.end}>{texts.kept(NOTICES_KEPT)}</p>
					)
				)}
			</div>
		</div>
	);
};
