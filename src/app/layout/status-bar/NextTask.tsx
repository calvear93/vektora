import { Icon, useLocale } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import {
	refreshScheduleAtom,
	scheduleInfoAtom,
} from '../../features/tasks/schedule.store.ts';
import { runsOpenAtom } from '../../features/tasks/tasks.store.ts';
import { timeLeft } from '../../features/usage/usage.model.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configOf } from '../../store/config.store.ts';
import { nextTask } from './status.model.ts';
import styles from './StatusBar.module.css';

/** How often what is left for the next one is written again, in milliseconds. */
const CLOCK = 30_000;

/**
 * The scheduled task that runs next, and in how long; the one that runs now, while
 * there is one. Pressed, it opens the history of the runs.
 *
 * @returns next task; nothing when no task is due
 */
export const NextTask = () => {
	const texts = useAppTexts().status;
	const { locale } = useLocale();
	const tasks = useAtomValue(configOf('tasks'))?.tasks;
	const info = useAtomValue(scheduleInfoAtom);
	const refresh = useSetAtom(refreshScheduleAtom);
	const openRuns = useSetAtom(runsOpenAtom);
	const [now, setNow] = useState(() => Date.now());
	const hasTasks = Boolean(tasks?.length);

	useEffect(() => {
		if (!hasTasks) return;

		const update = () => {
			setNow(Date.now());
			void refresh();
		};
		const listening = ipc().schedule.onChanged(update);
		const timer = setInterval(() => setNow(Date.now()), CLOCK);

		update();

		return () => {
			clearInterval(timer);
			void listening.then((stop) => stop());
		};
	}, [hasTasks, refresh, tasks]);

	const next = nextTask(info?.tasks ?? [], now);
	const name = tasks?.find(({ id }) => id === next?.id)?.name;

	if (!next || !name) return null;

	const when = () => {
		const { count, unit } = timeLeft(next.at, now);

		return new Intl.RelativeTimeFormat(locale, { style: 'short' }).format(
			count,
			unit,
		);
	};

	return (
		<button
			className={styles.item}
			data-priority='low'
			onClick={() => openRuns(true)}
			title={
				next.isRunning
					? texts.taskRunning(name)
					: texts.taskNext(
							name,
							new Intl.DateTimeFormat(locale, {
								hour: 'numeric',
								minute: '2-digit',
								weekday: 'long',
							}).format(next.at),
						)
			}
			type='button'
		>
			<Icon name='clock' size='sm' />
			<span className={styles.itemText}>{name}</span>
			<span>{next.isRunning ? texts.runningNow : when()}</span>
		</button>
	);
};
