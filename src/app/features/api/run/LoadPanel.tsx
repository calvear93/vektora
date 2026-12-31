import {
	Field,
	formatNumber,
	NumberInput,
	SegmentedControl,
	useLocale,
} from '#libs/ui-core';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { AppError } from '../../../ipc/app-error.ts';
import { errorWords } from '../../../ipc/error-words.ts';
import { type LoadReport, type LoadSecond } from '../../../ipc/ipc.model.ts';
import { statusTone } from '../../viewers/http/http.model.ts';
import {
	failedShare,
	LOAD_DEFAULTS,
	LOAD_KINDS,
	LOAD_LIMITS,
	type LoadSettings,
	shapeOf,
} from './load.model.ts';
import styles from './Run.module.css';

/** The room the drawing of who asks is made in. */
const SHAPE = { height: 36, width: 160 } as const;

/**
 * How a try is made: its kind, how many ask at once and for how long, with who asks
 * through it drawn beside.
 *
 * @param props - load options props
 * @param props.settings - how the try is made
 * @param props.isDisabled - whether it cannot be changed: a try is going
 * @param props.onChange - changes it
 *
 * @returns the options
 */
export const LoadOptions = ({
	isDisabled,
	onChange,
	settings,
}: {
	isDisabled: boolean;
	onChange: (settings: LoadSettings) => void;
	settings: LoadSettings;
}) => {
	const texts = useAppTexts().api.load;
	const shape = shapeOf(settings);
	const most = Math.max(...shape, 1);
	const points = shape
		.flatMap((users, at) => {
			const y = SHAPE.height - (users / most) * (SHAPE.height - 2) - 1;
			const step = SHAPE.width / shape.length;

			// steps, not slopes: who asks changes at once
			return [`${at * step},${y}`, `${(at + 1) * step},${y}`];
		})
		.join(' ');

	return (
		<div className={styles.load} data-load-options=''>
			<div className={styles.kinds}>
				<SegmentedControl
					aria-label={texts.kind}
					disabled={isDisabled}
					onValueChange={(kind) => onChange(LOAD_DEFAULTS[kind])}
					options={LOAD_KINDS.map((kind) => ({
						label: texts.kinds[kind],
						value: kind,
					}))}
					size='sm'
					value={settings.kind}
				/>
				<p>{texts.kindHints[settings.kind]}</p>
			</div>
			<div className={styles.loadFields}>
				<Field label={texts.users}>
					<NumberInput
						disabled={isDisabled || settings.kind === 'smoke'}
						max={LOAD_LIMITS.users}
						min={1}
						onValueChange={(users) =>
							onChange({ ...settings, users: users ?? 1 })
						}
						size='sm'
						stepper
						value={settings.users}
					/>
				</Field>
				<Field label={texts.seconds}>
					<NumberInput
						disabled={isDisabled}
						max={LOAD_LIMITS.seconds}
						min={1}
						onValueChange={(seconds) =>
							onChange({ ...settings, seconds: seconds ?? 1 })
						}
						size='sm'
						unit='s'
						value={settings.seconds}
					/>
				</Field>
				{settings.kind === 'load' && (
					<Field label={texts.ramp}>
						<NumberInput
							disabled={isDisabled}
							max={settings.seconds}
							min={0}
							onValueChange={(rampSeconds) =>
								onChange({
									...settings,
									rampSeconds: rampSeconds ?? 0,
								})
							}
							size='sm'
							unit='s'
							value={settings.rampSeconds}
						/>
					</Field>
				)}
				<svg
					aria-label={texts.shape}
					className={styles.shape}
					role='img'
					viewBox={`0 0 ${SHAPE.width} ${SHAPE.height}`}
				>
					<polygon
						points={`0,${SHAPE.height} ${points} ${SHAPE.width},${SHAPE.height}`}
					/>
					<polyline points={points} />
				</svg>
			</div>
			<p className={styles.loadNote}>
				{texts.limits(LOAD_LIMITS.users, LOAD_LIMITS.seconds / 60)}
			</p>
		</div>
	);
};

/**
 * How a try went, or goes: its numbers, what came second by second, and why what failed
 * did.
 *
 * @param props - load results props
 * @param props.seconds - how the seconds went, as they come
 * @param props.report - how it went, once it is over
 * @param props.isRunning - whether it is going
 *
 * @returns the results
 */
export const LoadResults = ({
	isRunning,
	report,
	seconds,
}: {
	isRunning: boolean;
	seconds: readonly LoadSecond[];
	report?: LoadReport;
}) => {
	const app = useAppTexts();
	const texts = app.api.load;
	const { locale } = useLocale();
	const number = (value: number) => formatNumber(value, locale);
	const took = (ms: number) => app.http.answer.took(number(ms));
	const done =
		report?.done ?? seconds.reduce((sum, one) => sum + one.done, 0);
	const failed =
		report?.failed ?? seconds.reduce((sum, one) => sum + one.failed, 0);
	const last = seconds.at(-1);
	const perSecond =
		report?.perSecond ??
		(seconds.length > 0
			? Math.round((done / seconds.length) * 10) / 10
			: 0);
	const share = failedShare(done, failed);
	const tiles: Array<readonly [label: string, value: string, tone?: string]> =
		[
			[texts.done, number(done)],
			[texts.perSecond, number(perSecond)],
			[
				texts.failed,
				`${number(share)} %`,
				share === 0 ? 'success' : share < 5 ? 'warning' : 'danger',
			],
			[texts.median, took(report?.medianMs ?? last?.medianMs ?? 0)],
			['p95', took(report?.p95Ms ?? last?.p95Ms ?? 0)],
			...(report ? [['p99', took(report.p99Ms)] as const] : []),
		];
	const tallest = Math.max(...seconds.map((one) => one.done), 1);
	const slowest = Math.max(...seconds.map((one) => one.p95Ms), 1);
	const problems = Object.entries(report?.problems ?? {}).toSorted(
		([, one], [, other]) => other - one,
	);
	const wordsOf = (code: string) =>
		code === 'status' || code === 'tests'
			? texts.problems[code]
			: errorWords(new AppError(code, code));

	return (
		<div className={styles.loadResults} data-load-results=''>
			<dl className={styles.loadTiles}>
				{tiles.map(([label, value, tone]) => (
					<div key={label}>
						<dt>{label}</dt>
						<dd data-tone={tone}>{value}</dd>
					</div>
				))}
			</dl>
			{report && report.end !== 'done' && (
				<p className={styles.loadNote} data-tone='warning'>
					{texts.ends[report.end]}
				</p>
			)}
			<section aria-label={texts.bySecond}>
				<h3>
					{texts.bySecond}
					{isRunning && last && (
						<small aria-live='polite'>
							{texts.asking(last.users)}
						</small>
					)}
				</h3>
				{seconds.length === 0 ? (
					<p className={styles.loadNote}>{texts.waiting}</p>
				) : (
					<ol className={styles.loadChart}>
						{seconds.map((one) => (
							<li
								key={one.second}
								title={texts.secondOf(
									one.second + 1,
									one.users,
									one.done,
									one.failed,
									took(one.p95Ms),
								)}
							>
								<span
									className={styles.loadTime}
									style={{
										insetBlockEnd: `${(one.p95Ms / slowest) * 100}%`,
									}}
								/>
								<span
									className={styles.loadBar}
									style={{
										blockSize: `${Math.max((one.done / tallest) * 100, one.done > 0 ? 3 : 0)}%`,
									}}
								>
									{one.failed > 0 && (
										<span
											style={{
												blockSize: `${(one.failed / one.done) * 100}%`,
											}}
										/>
									)}
								</span>
							</li>
						))}
					</ol>
				)}
				<p className={styles.loadLegend}>
					<span data-mark='done'>{texts.legend.done}</span>
					<span data-mark='failed'>{texts.legend.failed}</span>
					<span data-mark='time'>{texts.legend.time}</span>
				</p>
			</section>
			{report && (
				<section aria-label={texts.times}>
					<h3>{texts.times}</h3>
					<dl className={styles.loadFacts}>
						{(
							[
								[texts.least, report.minMs],
								[texts.mean, report.meanMs],
								[texts.median, report.medianMs],
								['p90', report.p90Ms],
								['p95', report.p95Ms],
								['p99', report.p99Ms],
								[texts.most, report.maxMs],
							] as const
						).map(([label, ms]) => (
							<div key={label}>
								<dt>{label}</dt>
								<dd>{took(ms)}</dd>
							</div>
						))}
					</dl>
				</section>
			)}
			{report && Object.keys(report.statuses).length > 0 && (
				<section aria-label={texts.statuses}>
					<h3>{texts.statuses}</h3>
					<ul className={styles.loadStatuses}>
						{Object.entries(report.statuses).map(
							([status, count]) => (
								<li key={status}>
									<b
										data-tone={
											status === 'none'
												? 'danger'
												: statusTone(Number(status))
										}
									>
										{status === 'none'
											? texts.noAnswer
											: status}
									</b>
									{number(count)}
								</li>
							),
						)}
					</ul>
				</section>
			)}
			{problems.length > 0 && (
				<section aria-label={texts.why}>
					<h3>{texts.why}</h3>
					<ul className={styles.loadProblems}>
						{problems.map(([code, count]) => (
							<li key={code}>
								<b>{number(count)}</b>
								{wordsOf(code)}
							</li>
						))}
					</ul>
				</section>
			)}
		</div>
	);
};
