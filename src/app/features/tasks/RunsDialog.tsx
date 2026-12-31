import { errorWords } from '../../ipc/error-words.ts';
import {
	Badge,
	Button,
	Dialog,
	Spinner,
	toast,
	useConfirm,
	useLocale,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { MoreRow } from '../lists/MoreRow.tsx';
import {
	canContinue,
	formatDuration,
	runDuration,
	runTone,
} from './tasks.model.ts';
import { refreshScheduleAtom, runsAtom } from './schedule.store.ts';
import { continueRunAtom, runsOpenAtom } from './tasks.store.ts';
import styles from './RunsDialog.module.css';

/** How many runs are on show at first, and added as their end comes near. */
const STEP = 40;

/** How many runs the core keeps (`HISTORY` in schedule.rs). */
const RUNS_KEPT = 200;

const reason = errorWords;

/**
 * The history of the tasks: how each run went and, for the one chosen, what the
 * agent said. It also follows the schedule for the whole app: what changes in the
 * core is read again, and the core is told the language of the interface.
 *
 * @returns runs dialog
 */
export const RunsDialog = () => {
	const texts = useAppTexts().tasks;
	const { locale } = useLocale();
	const confirm = useConfirm();
	const [isOpen, setOpen] = useAtom(runsOpenAtom);
	const runs = useAtomValue(runsAtom);
	const refresh = useSetAtom(refreshScheduleAtom);
	const continueRun = useSetAtom(continueRunAtom);
	const [chosenId, setChosenId] = useState<string | null>(null);
	const [shownRuns, setShownRuns] = useState(STEP);
	// what the chosen run said, with the run and the state it was read for
	const [log, setLog] = useState<{ key: string; text: string } | null>(null);
	const chosen = runs?.find(({ id }) => id === chosenId) ?? runs?.[0];
	const logKey = chosen ? `${chosen.id}:${chosen.status}` : '';

	// the tray and the notices of the system speak the language of the interface
	useEffect(() => {
		void ipc()
			.schedule.setLanguage(locale)
			.catch(() => undefined);
	}, [locale]);

	// a run that starts or ends anywhere is seen here
	useEffect(() => {
		let stop: (() => void) | undefined;
		let isGone = false;

		void (async () => {
			const off = await ipc().schedule.onChanged(() => void refresh());

			if (isGone) off();
			else stop = off;
		})();

		return () => {
			isGone = true;
			stop?.();
		};
	}, [refresh]);

	useEffect(() => {
		if (isOpen) void refresh();
	}, [isOpen, refresh]);

	// what a run said is read when it is chosen, and again when it ends
	useEffect(() => {
		if (!isOpen || !chosen) return;

		let isCurrent = true;

		void (async () => {
			const text = await ipc()
				.schedule.log(chosen.id)
				.catch((error: unknown) => reason(error));

			if (isCurrent) setLog({ key: logKey, text });
		})();

		return () => {
			isCurrent = false;
		};
		// the run is read by its id and its state, not by the object that holds them
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [isOpen, logKey]);

	if (!isOpen) return null;

	const when = new Intl.DateTimeFormat(locale, {
		dateStyle: 'medium',
		timeStyle: 'short',
	});

	const clear = async () => {
		const isSure = await confirm({
			confirmLabel: texts.clear,
			message: texts.clearMessage,
			title: texts.clearTitle,
			tone: 'danger',
		});

		if (!isSure) return;

		try {
			await ipc().schedule.clear();
		} catch (error) {
			toast(reason(error), { tone: 'danger' });
		}

		await refresh();
	};

	const took = chosen && runDuration(chosen);
	const said =
		chosen?.status === 'missed'
			? texts.missed(chosen.times)
			: chosen && chosen.status !== 'ok' && chosen.status !== 'running'
				? texts.statusHint[chosen.status]
				: '';

	// what the run said, once read; its answer meanwhile
	const shown =
		(log?.key === logKey ? log.text : '') || (chosen?.summary ?? '');

	return (
		<Dialog
			footer={
				<Button
					disabled={!runs?.some(({ status }) => status !== 'running')}
					icon='trash'
					onClick={() => void clear()}
					variant='ghost'
				>
					{texts.clear}
				</Button>
			}
			labels={{ close: texts.closeHistory }}
			onOpenChange={(next) => {
				setOpen(next);
				setShownRuns(STEP);
			}}
			open
			size='lg'
			title={texts.historyTitle}
		>
			{!runs && <Spinner label={texts.loading} />}
			{runs?.length === 0 && (
				<p className={styles.empty}>{texts.noRuns}</p>
			)}
			{runs && runs.length > 0 && chosen && (
				<div className={styles.layout}>
					<ul aria-label={texts.runs} className={styles.runs}>
						{runs.slice(0, shownRuns).map((run) => (
							<li key={run.id}>
								<button
									aria-current={run.id === chosen.id}
									className={styles.run}
									onClick={() => setChosenId(run.id)}
									type='button'
								>
									<span className={styles.name}>
										{run.taskName}
									</span>
									<Badge tone={runTone(run.status)}>
										{texts.status[run.status]}
									</Badge>
									<span className={styles.when}>
										{when.format(new Date(run.startedAt))}
									</span>
								</button>
							</li>
						))}
						{shownRuns < runs.length && (
							<li>
								<MoreRow
									count={shownRuns}
									onMore={() =>
										setShownRuns(shownRuns + STEP)
									}
								/>
							</li>
						)}
						{shownRuns >= runs.length &&
							runs.length >= RUNS_KEPT && (
								<li className={styles.end}>
									{texts.runsKept(RUNS_KEPT)}
								</li>
							)}
					</ul>
					<section
						aria-label={texts.runOf(chosen.taskName)}
						className={styles.detail}
					>
						<header className={styles.head}>
							<strong>{chosen.taskName}</strong>
							<Badge tone={runTone(chosen.status)}>
								{texts.status[chosen.status]}
							</Badge>
							<span className={styles.when}>
								{texts.triggers[chosen.trigger]}
								{typeof took === 'number' &&
									` · ${formatDuration(took)}`}
							</span>
							{chosen.status === 'running' && (
								<Button
									icon='square'
									onClick={() =>
										void ipc().schedule.stop(chosen.id)
									}
									size='sm'
									variant='outlined'
								>
									{texts.stop}
								</Button>
							)}
							{canContinue(chosen.status, chosen.trigger) && (
								<Button
									icon='terminal'
									onClick={() => void continueRun(chosen)}
									size='sm'
									title={texts.continueHint}
									variant='outlined'
								>
									{texts.continue}
								</Button>
							)}
						</header>
						{said && <p className={styles.said}>{said}</p>}
						{chosen.status === 'running' && (
							<Spinner label={texts.status.running} />
						)}
						{shown !== '' && (
							// what scrolls is reached with the keyboard too
							// eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
							<pre className={styles.log} tabIndex={0}>
								{shown}
							</pre>
						)}
					</section>
				</div>
			)}
		</Dialog>
	);
};
