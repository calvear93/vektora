import {
	Button,
	Checkbox,
	Dialog,
	fold,
	Input,
	Select,
	useLocale,
} from '#libs/ui-core';
import { useMemo, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import {
	type ColumnSummary,
	type CsvFilter,
	FILTER_TESTS,
	type FilterTest,
	type ValueCount,
} from './csv.arrange.ts';
import styles from './CsvDialogs.module.css';

/** How many values are offered at once: the rest are found by their name. */
const OFFERED = 200;

/** The tests that ask for nothing else. */
const ALONE: ReadonlySet<string> = new Set(['empty', 'filled']);

export interface FilterDialogProps {
	/** The one it has. */
	filter: CsvFilter | undefined;
	title: string;
	values: readonly ValueCount[];
	onApply: (filter: CsvFilter | undefined) => void;
	onClose: () => void;
}

/**
 * What the rows on show say in a column: one of some values, or what a test asks for.
 *
 * @param props - filter dialog props
 *
 * @returns filter dialog
 */
export const FilterDialog = ({
	filter,
	onApply,
	onClose,
	title,
	values,
}: FilterDialogProps) => {
	const texts = useAppTexts().viewers.csv;
	const { locale } = useLocale();
	const [way, setWay] = useState<'values' | FilterTest>(
		filter?.kind === 'test' ? filter.test : 'values',
	);
	const [value, setValue] = useState(
		filter?.kind === 'test' ? filter.value : '',
	);
	const [chosen, setChosen] = useState<readonly string[]>(
		filter?.kind === 'values' ? filter.values : [],
	);
	const [search, setSearch] = useState('');
	const found = useMemo(() => {
		const wanted = fold(search.trim());

		return wanted
			? values.filter(({ value: one }) => fold(one).includes(wanted))
			: values;
	}, [search, values]);
	const isWhole =
		way === 'values'
			? chosen.length > 0
			: ALONE.has(way) || value.trim() !== '';
	const apply = () => {
		if (!isWhole) return;

		onApply(
			way === 'values'
				? { kind: 'values', values: chosen }
				: { kind: 'test', test: way, value },
		);
		onClose();
	};

	return (
		<Dialog
			footer={
				<>
					{filter && (
						<Button
							onClick={() => {
								onApply(undefined);
								onClose();
							}}
							variant='outlined'
						>
							{texts.removeFilter}
						</Button>
					)}
					<Button disabled={!isWhole} onClick={apply}>
						{texts.apply}
					</Button>
				</>
			}
			onOpenChange={onClose}
			open
			size='sm'
			title={title}
		>
			<form
				className={styles.filter}
				onSubmit={(event) => {
					event.preventDefault();
					apply();
				}}
			>
				<Select
					aria-label={texts.filterWay}
					onChange={(event) =>
						setWay(event.target.value as FilterTest)
					}
					options={[
						{ label: texts.filterOneOf, value: 'values' },
						...FILTER_TESTS.map((test) => ({
							label: texts.tests[test],
							value: test,
						})),
					]}
					value={way}
				/>
				{way === 'values' ? (
					<>
						<Input
							aria-label={texts.findValue}
							onChange={(event) => setSearch(event.target.value)}
							placeholder={texts.findValue}
							type='search'
							value={search}
						/>
						<ul className={styles.values}>
							{found
								.slice(0, OFFERED)
								.map(({ count, value: one }) => (
									<li key={one}>
										<Checkbox
											checked={chosen.includes(one)}
											onChange={() =>
												setChosen((now) =>
													now.includes(one)
														? now.filter(
																(other) =>
																	other !==
																	one,
															)
														: [...now, one],
												)
											}
										>
											<span className={styles.value}>
												<span>
													{one.trim() ||
														texts.noValue}
												</span>
												<small>
													{count.toLocaleString(
														locale,
													)}
												</small>
											</span>
										</Checkbox>
									</li>
								))}
						</ul>
						{found.length > OFFERED && (
							<small className={styles.more}>
								{texts.moreValues(found.length - OFFERED)}
							</small>
						)}
					</>
				) : (
					!ALONE.has(way) && (
						<Input
							aria-label={texts.filterValue}
							onChange={(event) => setValue(event.target.value)}
							placeholder={texts.filterValue}
							value={value}
						/>
					)
				)}
			</form>
		</Dialog>
	);
};

export interface SummaryDialogProps {
	summary: ColumnSummary;
	title: string;
	onClose: () => void;
}

/**
 * What a column has, at a glance.
 *
 * @param props - summary dialog props
 *
 * @returns summary dialog
 */
export const SummaryDialog = ({
	onClose,
	summary,
	title,
}: SummaryDialogProps) => {
	const texts = useAppTexts().viewers.csv;
	const { locale } = useLocale();
	const told = (value: number) =>
		value.toLocaleString(locale, { maximumFractionDigits: 6 });
	const facts: Array<[keyof typeof texts.facts, string | undefined]> = [
		['rows', told(summary.rows)],
		['empty', told(summary.empty)],
		['distinct', told(summary.distinct)],
		['odd', summary.odd > 0 ? told(summary.odd) : undefined],
		['min', summary.min],
		['max', summary.max],
		['sum', summary.sum === undefined ? undefined : told(summary.sum)],
		['mean', summary.mean === undefined ? undefined : told(summary.mean)],
	];

	return (
		<Dialog onOpenChange={onClose} open size='sm' title={title}>
			<dl className={styles.facts}>
				{facts.map(
					([name, value]) =>
						value !== undefined && (
							<div key={name}>
								<dt>{texts.facts[name]}</dt>
								<dd>{value}</dd>
							</div>
						),
				)}
			</dl>
		</Dialog>
	);
};

/** What is going to be written in the file, to be looked at before. */
export interface Conversion {
	/** How many cells, or how many lines, change. */
	count: number;
	isOfLines: boolean;
	/** How many cannot be read, and stay as they are. */
	left: number;
	samples: ReadonlyArray<readonly [before: string, after: string]>;
	title: string;
	apply: () => void;
}

export interface ConvertDialogProps {
	conversion: Conversion;
	onClose: () => void;
}

/**
 * What a conversion does to the file, before it is done: some values as they are and as
 * they will be, how many there are, and how many cannot be read.
 *
 * @param props - convert dialog props
 *
 * @returns convert dialog
 */
export const ConvertDialog = ({
	conversion: { apply, count, isOfLines, left, samples, title },
	onClose,
}: ConvertDialogProps) => {
	const texts = useAppTexts().viewers.csv;

	return (
		<Dialog
			footer={
				<Button
					disabled={count === 0}
					onClick={() => {
						apply();
						onClose();
					}}
				>
					{texts.convertApply}
				</Button>
			}
			onOpenChange={onClose}
			open
			size='sm'
			title={title}
		>
			{samples.length > 0 && (
				<table className={styles.samples}>
					<thead>
						<tr>
							<th>{texts.convertBefore}</th>
							<th>{texts.convertAfter}</th>
						</tr>
					</thead>
					<tbody>
						{samples.map(([before, after]) => (
							<tr key={before}>
								<td>{before}</td>
								<td>{after}</td>
							</tr>
						))}
					</tbody>
				</table>
			)}
			<p className={styles.told}>
				{count === 0
					? texts.convertNothing
					: isOfLines
						? texts.convertLines(count)
						: texts.convertCount(count)}
			</p>
			{left > 0 && (
				<p className={styles.told}>{texts.convertLeft(left)}</p>
			)}
		</Dialog>
	);
};
