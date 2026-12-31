import {
	Button,
	Dialog,
	Icon,
	type IconName,
	Progress,
	toast,
	useDialogs,
	useLocale,
} from '#libs/ui-core';
import { useAtom, useAtomValue } from 'jotai';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type ExportJob } from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { sizeText } from '../../files/FileCard.tsx';
import { dbErrorDetail, dbErrorOf, dbErrorText } from '../engines.ts';
import { fileName, secondsLeft, totalOf } from './export.model.ts';
import { exportsAtom, exportsOpenAtom } from './exports.store.ts';
import styles from './Exports.module.css';

const ICONS: Record<ExportJob['state'], IconName> = {
	done: 'check-circle',
	failed: 'alert-triangle',
	paused: 'pause',
	running: 'loader',
	waiting: 'clock',
};

const TONES: Partial<Record<ExportJob['state'], 'success' | 'warning'>> = {
	done: 'success',
	failed: 'warning',
};

/** How long something took, or has left, as a person says it. */
const timeText = (
	seconds: number,
	texts: {
		hours: (count: number, minutes: number) => string;
		minutes: (count: number) => string;
		seconds: (count: number) => string;
	},
) => {
	const whole = Math.max(1, Math.round(seconds));

	if (whole < 90) return texts.seconds(whole);

	const minutes = Math.round(whole / 60);

	return minutes < 90
		? texts.minutes(minutes)
		: texts.hours(Math.floor(minutes / 60), minutes % 60);
};

const Job = ({ job }: { job: ExportJob }) => {
	const { errors, exports: texts } = useAppTexts().data;
	const { locale } = useLocale();
	const dialogs = useDialogs();
	const bridge = ipc().exports;
	const name = fileName(job);
	const total = totalOf(job);
	const left = secondsLeft(job);
	const rows = job.rows.toLocaleString(locale);
	const error = job.error && dbErrorOf(job.error);
	const attempt = (work: Promise<void>) =>
		void work.catch((thrown: unknown) => {
			const told = dbErrorOf(thrown);

			toast(dbErrorText(told, errors), {
				description: dbErrorDetail(told),
				tone: 'danger',
			});
		});
	const drop = async () => {
		const isSure =
			job.state === 'done' ||
			job.rows === 0 ||
			(await dialogs.confirm({
				confirmLabel: texts.discard,
				icon: 'trash',
				message: texts.discardMessage(rows),
				title: texts.discardTitle(name),
				tone: 'danger',
			}));

		if (isSure) attempt(bridge.remove(job.id));
	};
	const again = async () => {
		const isSure =
			job.rows === 0 ||
			(await dialogs.confirm({
				confirmLabel: texts.startAgain,
				message: texts.startAgainMessage(rows),
				title: texts.startAgainTitle(name),
			}));

		if (isSure) attempt(bridge.resume(job.id, true));
	};
	const canGoOn = job.canResume && job.rows > 0;
	const facts = {
		done: [
			texts.rows(rows),
			sizeText(job.bytes, locale),
			texts.took(timeText(job.elapsed / 1000, texts.times)),
		],
		failed: [canGoOn ? texts.safe(rows) : texts.fromTheStart],
		paused: [canGoOn ? texts.pausedAt(rows) : texts.fromTheStart],
		running: [
			total
				? texts.rowsOf(rows, total.toLocaleString(locale))
				: texts.rows(rows),
			job.speed > 0 &&
				texts.speed(Math.round(job.speed).toLocaleString(locale)),
			left !== undefined && texts.left(timeText(left, texts.times)),
		],
		waiting: [texts.waits],
	}[job.state].filter(Boolean);
	const isRetrying = job.state === 'running' && job.attempt > 0;

	return (
		<li className={styles.job} data-job={job.id} data-state={job.state}>
			<Icon name={ICONS[job.state]} />
			<div className={styles.about}>
				{total || job.state === 'running' || job.state === 'done' ? (
					<Progress
						label={name}
						max={total ?? 100}
						title={job.spec.file}
						tone={TONES[job.state] ?? 'brand'}
						value={
							job.state === 'done'
								? (total ?? 100)
								: total && job.rows
						}
					/>
				) : (
					// how much of it that is, nobody knows
					<strong title={job.spec.file}>{name}</strong>
				)}
				<p>{facts.join(' · ')}</p>
				{error && (isRetrying || job.state === 'failed') && (
					<p className={styles.error}>
						{isRetrying
							? texts.retrying(job.attempt, job.spec.retries)
							: error.kind === 'lost'
								? texts.wasLost
								: dbErrorText(error, errors)}
						{dbErrorDetail(error) && (
							<small>{dbErrorDetail(error)}</small>
						)}
					</p>
				)}
			</div>
			<div className={styles.actions}>
				{(job.state === 'running' || job.state === 'waiting') && (
					<Button
						icon='pause'
						onClick={() => attempt(bridge.pause(job.id))}
						size='sm'
						title={job.canResume ? undefined : texts.pauseWhole}
						variant='outlined'
					>
						{job.canResume ? texts.pause : texts.stop}
					</Button>
				)}
				{(job.state === 'paused' || job.state === 'failed') && (
					<Button
						icon={canGoOn ? 'play' : 'refresh'}
						onClick={() =>
							canGoOn
								? attempt(bridge.resume(job.id, false))
								: void again()
						}
						size='sm'
					>
						{canGoOn ? texts.resume : texts.startAgain}
					</Button>
				)}
				{job.state === 'done' && (
					<Button
						icon='folder-open'
						onClick={() =>
							attempt(
								ipc().files.reveal(
									job.files[0] ?? job.spec.file,
								),
							)
						}
						size='sm'
						variant='outlined'
					>
						{texts.openFolder}
					</Button>
				)}
				<Button
					icon={job.state === 'done' ? 'close' : 'trash'}
					iconOnly
					onClick={() => void drop()}
					size='sm'
					title={job.state === 'done' ? texts.forget : texts.discard}
					variant='ghost'
				>
					{job.state === 'done' ? texts.forget : texts.discard}
				</Button>
			</div>
		</li>
	);
};

/**
 * The tables that are being taken to a file, and the ones that were: how far each one is,
 * and what can be done with it.
 *
 * @returns dialog of the exports, while it is open
 */
export const ExportsDialog = () => {
	const texts = useAppTexts().data.exports;
	const jobs = useAtomValue(exportsAtom);
	const [isOpen, setOpen] = useAtom(exportsOpenAtom);

	return (
		<Dialog
			description={texts.about}
			onOpenChange={setOpen}
			open={isOpen}
			size='lg'
			title={texts.title}
		>
			{jobs.length === 0 ? (
				<p className={styles.empty}>{texts.empty}</p>
			) : (
				<ul className={styles.jobs}>
					{jobs.map((job) => (
						<Job job={job} key={job.id} />
					))}
				</ul>
			)}
		</Dialog>
	);
};
