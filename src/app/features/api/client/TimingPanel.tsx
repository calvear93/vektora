import { formatNumber, useLocale } from '#libs/ui-core';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type HttpResponse } from '../../../ipc/ipc.model.ts';
import {
	headersBytes,
	slowestOf,
	spreadOf,
	stagesOfAnswer,
} from '../network/timings.model.ts';
import styles from './Answer.module.css';

const UNITS = ['B', 'KB', 'MB'] as const;

/**
 * A size as a person reads it, with its unit.
 *
 * @param bytes - the size
 * @param locale - the language its number is written in
 *
 * @returns the text
 */
export const sizeText = (bytes: number, locale: string) => {
	const at = bytes < 1024 ? 0 : bytes < 1024 ** 2 ? 1 : 2;

	return `${formatNumber(Math.round((bytes / 1024 ** at) * 10) / 10, locale)} ${UNITS[at]}`;
};

/**
 * Where the time of an answer went, stage by stage: each with its bar where it happened
 * in the whole, how long it took and its share.
 *
 * @param props - stages props
 * @param props.response - the answer
 * @param props.isWide - whether it has the room of a panel, and tells the shares
 *
 * @returns the stages
 */
export const Stages = ({
	isWide = false,
	response,
}: {
	response: HttpResponse;
	isWide?: boolean;
}) => {
	const app = useAppTexts();
	const { locale } = useLocale();
	const total = Math.max(response.elapsedMs, 1);
	const stages = stagesOfAnswer(response);

	return (
		<dl className={styles.stages} data-wide={isWide || undefined}>
			{stages.map(({ ms, stage, startMs }) => (
				<div key={stage} style={{ display: 'contents' }}>
					<dt>{app.api.stages[stage]}</dt>
					<span className={styles.stage} data-stage={stage}>
						<span
							style={{
								inlineSize: `${Math.max((ms / total) * 100, 1)}%`,
								insetInlineStart: `${Math.min((startMs / total) * 100, 99)}%`,
							}}
						/>
					</span>
					<dd>
						{app.http.answer.took(formatNumber(ms, locale))}
						{isWide && (
							<span className={styles.share}>
								{`${formatNumber(Math.round((ms / total) * 100), locale)} %`}
							</span>
						)}
					</dd>
				</div>
			))}
		</dl>
	);
};

/**
 * How an answer went, in numbers: how long it took and how much it is, where the time
 * went, and how it compares with the answers this request had before.
 *
 * @param props - timing panel props
 * @param props.response - the answer
 * @param props.earlier - how long the answers before it took, the newest first
 *
 * @returns the panel
 */
export const TimingPanel = ({
	earlier,
	response,
}: {
	earlier: readonly number[];
	response: HttpResponse;
}) => {
	const app = useAppTexts();
	const texts = app.api.timing;
	const { locale } = useLocale();
	const took = (ms: number) =>
		app.http.answer.took(formatNumber(Math.round(ms * 10) / 10, locale));
	const slowest = slowestOf(stagesOfAnswer(response));
	// as they happened: the oldest first, and this one last
	const runs = [...earlier.toReversed(), response.elapsedMs];
	const spread = spreadOf(runs);
	const tallest = Math.max(...runs, 1);
	const redirects = response.redirects?.length ?? 0;
	const tiles: Array<readonly [label: string, value: string]> = [
		[texts.total, took(response.elapsedMs)],
		[texts.firstByte, took(response.firstByteMs)],
		[texts.body, sizeText(response.size, locale)],
		[texts.headers, sizeText(headersBytes(response.headers), locale)],
		...(redirects > 0
			? [[texts.redirects, formatNumber(redirects, locale)] as const]
			: []),
	];

	return (
		<div className={styles.timing} data-timing=''>
			<dl className={styles.tiles}>
				{tiles.map(([label, value]) => (
					<div key={label}>
						<dt>{label}</dt>
						<dd>{value}</dd>
					</div>
				))}
			</dl>
			<section aria-label={app.api.time}>
				<h3>{app.api.time}</h3>
				<Stages isWide response={response} />
				{slowest && (
					<p className={styles.timingNote}>
						{texts.most(
							app.api.stages[slowest.stage],
							formatNumber(
								Math.round(slowest.share * 100),
								locale,
							),
						)}
					</p>
				)}
			</section>
			{spread && (
				<section aria-label={texts.history}>
					<h3>{texts.history}</h3>
					<ol className={styles.runs}>
						{runs.map((ms, at) => (
							<li
								aria-current={
									at === runs.length - 1 ? 'true' : undefined
								}
								key={at}
								style={{
									blockSize: `${Math.max((ms / tallest) * 100, 4)}%`,
								}}
								title={took(ms)}
							/>
						))}
					</ol>
					<p className={styles.timingNote}>
						{texts.spread(
							took(spread.minMs),
							took(spread.medianMs),
							took(spread.maxMs),
						)}
					</p>
				</section>
			)}
		</div>
	);
};
