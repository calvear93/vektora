import {
	Button,
	formatNumber,
	Icon,
	Input,
	useLocale,
	VirtualList,
	type VirtualListHandle,
} from '#libs/ui-core';
import {
	type CSSProperties,
	useDeferredValue,
	useMemo,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ToolButton } from '../../git/ToolButton.tsx';
import { MENU_ICONS } from '../../menus/menu-icons.ts';
import { type MenuItem, showMenu } from '../../menus/menu.model.ts';
import {
	type JsonRow,
	type JsonType,
	pick,
	plainText,
	readPath,
	rowsOf,
	shutAtFirst,
	type Step,
	writePath,
} from './json-tree.model.ts';
import styles from './Answer.module.css';

export interface JsonTreeProps {
	/** What it is of, for who cannot see it. */
	label: string;
	value: unknown;
	/** Keeps a value for other requests: the way to it is given. */
	onKeep?: (path: string, label: string) => void;
}

const BRACKETS: Partial<Record<JsonType, [string, string]>> = {
	list: ['[', ']'],
	object: ['{', '}'],
};

const NONE: ReadonlySet<string> = new Set();

/** How long a text may be in a line: the rest is in the look as text. */
const LONGEST = 400;

/** What a value says in its line. */
const said = ({ type, value }: JsonRow) => {
	const text = type === 'text' ? JSON.stringify(value) : plainText(value);

	return text.length > LONGEST ? `${text.slice(0, LONGEST)}…` : text;
};

/** Whether a line has what is looked for: in its name, or in its value. */
const has = (row: JsonRow, wanted: string) =>
	row.kind !== 'end' &&
	((typeof row.label === 'string' &&
		row.label.toLowerCase().includes(wanted)) ||
		(row.kind === 'value' &&
			plainText(row.value).toLowerCase().includes(wanted)));

/**
 * An answer in JSON that is folded and unfolded, searched, and narrowed to a path. A
 * value is copied, or kept in a variable for the requests after it.
 *
 * @param props - json tree props
 *
 * @returns json tree
 */
export const JsonTree = ({ label, onKeep, value }: JsonTreeProps) => {
	const texts = useAppTexts().api;
	const { locale } = useLocale();
	const [shut, setShut] = useState<ReadonlySet<string>>(() =>
		shutAtFirst(value),
	);
	const [query, setQuery] = useState('');
	const [path, setPath] = useState('');
	const [at, setAt] = useState(0);
	const list = useRef<VirtualListHandle>(null);
	// what is typed does not wait for a long answer to be looked through
	const wanted = useDeferredValue(query).trim().toLowerCase();
	const steps = useMemo(() => readPath(path), [path]);
	const isNarrowed = path.trim() !== '' && steps !== null;
	const picked = useMemo(
		() => (isNarrowed && steps ? pick(value, steps) : null),
		[isNarrowed, steps, value],
	);
	// one place is shown as it is; several, one after the other
	const shown =
		picked?.length === 1
			? picked[0].value
			: picked
				? picked.map((one) => one.value)
				: value;
	const rows = useMemo(
		// what is looked for may be in what is shut
		() => rowsOf(shown, wanted === '' ? shut : NONE),
		[shown, shut, wanted],
	);
	const found = useMemo(
		() =>
			wanted === ''
				? []
				: rows.flatMap((row, index) =>
						has(row, wanted) ? [index] : [],
					),
		[rows, wanted],
	);
	const current = found[Math.min(at, found.length - 1)];

	/** Where a line is in the whole answer, and not only in what is shown of it. */
	const wholeWay = (row: JsonRow): Step[] => {
		if (!picked) return row.steps;
		if (picked.length === 1) return [...picked[0].steps, ...row.steps];

		const [first, ...rest] = row.steps;

		return typeof first === 'number'
			? [...(picked[first]?.steps ?? []), ...rest]
			: [];
	};
	const go = (by: number) => {
		if (found.length === 0) return;

		const next = (at + by + found.length) % found.length;

		setAt(next);
		list.current?.reveal(found[next]);
	};
	const toggle = (id: string) =>
		setShut((held) => {
			const next = new Set(held);

			if (!next.delete(id)) next.add(id);

			return next;
		});
	const copy = (text: string) =>
		void navigator.clipboard.writeText(text).catch(() => undefined);
	const menuOf = (row: JsonRow): MenuItem[] => {
		const way = writePath(wholeWay(row));

		return [
			{
				id: 'value',
				icon: MENU_ICONS.copy,
				label: texts.copyValue,
				onSelect: () => copy(plainText(row.value)),
			},
			{
				id: 'path',
				icon: MENU_ICONS.copyRelative,
				label: texts.copyPath,
				onSelect: () => copy(way),
			},
			...(onKeep && row.kind === 'value' && way !== ''
				? [
						{ type: 'separator' as const },
						{
							id: 'keep',
							icon: MENU_ICONS.variable,
							label: texts.keep,
							onSelect: () =>
								onKeep(way, String(row.label ?? '')),
						},
					]
				: []),
		];
	};

	return (
		<>
			<div className={styles.lines} data-json=''>
				{picked?.length === 0 ? (
					<p className={styles.note}>{texts.filterEmpty}</p>
				) : (
					<VirtualList
						aria-label={label}
						arrows
						as='div'
						className={styles.tree}
						handle={list}
						itemKey={({ id }) => id}
						items={rows}
						renderRow={(row, place, index) => {
							const [opens, closes] = BRACKETS[row.type] ?? [
								'',
								'',
							];
							const isShut = row.kind === 'shut';

							return (
								<div
									{...place}
									className={styles.row}
									data-current={
										index === current || undefined
									}
									data-found={
										(wanted !== '' && has(row, wanted)) ||
										undefined
									}
									onContextMenu={(event) => {
										event.stopPropagation();
										if (row.kind !== 'end')
											showMenu(event, menuOf(row));
									}}
									style={
										{
											'--depth': row.depth,
										} as CSSProperties
									}
								>
									{row.kind === 'open' ||
									(isShut && row.count !== 0) ? (
										<button
											aria-expanded={row.kind === 'open'}
											aria-label={`${row.label ?? label} ${row.type === 'list' ? texts.count(row.count ?? 0) : texts.fields(row.count ?? 0)}`}
											className={styles.fold}
											onClick={() => toggle(row.id)}
											type='button'
										>
											<Icon
												name={
													row.kind === 'open'
														? 'chevron-down'
														: 'chevron-right'
												}
												size='sm'
											/>
										</button>
									) : (
										<span className={styles.fold} />
									)}
									{row.label !== undefined && (
										<span
											className={styles.key}
											data-place={
												typeof row.label === 'number' ||
												undefined
											}
										>
											{row.label}
										</span>
									)}
									{row.kind === 'value' ? (
										<span
											className={styles.value}
											data-type={row.type}
										>
											{said(row)}
										</span>
									) : (
										<span className={styles.bracket}>
											{row.kind === 'open' && opens}
											{row.kind === 'end' && closes}
											{isShut && (
												<>
													{opens}
													{row.count === 0 ? '' : '…'}
													{closes}
													{row.count !== 0 && (
														<small>
															{row.type === 'list'
																? texts.count(
																		row.count ??
																			0,
																	)
																: (row.hint ??
																	texts.fields(
																		row.count ??
																			0,
																	))}
														</small>
													)}
												</>
											)}
										</span>
									)}
									{row.kind !== 'end' && (
										<span className={styles.rowTools}>
											<Button
												icon='more'
												iconOnly
												onClick={(event) =>
													showMenu(
														event.currentTarget,
														menuOf(row),
													)
												}
												size='sm'
												tabIndex={-1}
												variant='ghost'
											>
												{writePath(wholeWay(row)) ||
													label}
											</Button>
										</span>
									)}
								</div>
							);
						}}
					/>
				)}
			</div>
			<div className={styles.foot}>
				<Input
					aria-invalid={steps === null || undefined}
					aria-label={texts.filter}
					className={styles.path}
					onChange={(event) => {
						setPath(event.target.value);
						setAt(0);
					}}
					placeholder={texts.filter}
					size='sm'
					spellCheck={false}
					title={steps === null ? texts.filterWrong : undefined}
					value={path}
				/>
				<Input
					aria-label={texts.search}
					className={styles.search}
					onChange={(event) => {
						setQuery(event.target.value);
						setAt(0);
						requestAnimationFrame(() => list.current?.reveal(0));
					}}
					onKeyDown={(event) => {
						if (event.key === 'Enter') {
							event.preventDefault();
							go(event.shiftKey ? -1 : 1);
						}
						if (event.key === 'Escape' && query !== '') {
							event.stopPropagation();
							setQuery('');
						}
					}}
					placeholder={texts.search}
					size='sm'
					spellCheck={false}
					value={query}
				/>
				{wanted !== '' && (
					<>
						<span className={styles.count} role='status'>
							{texts.foundOf(
								formatNumber(
									found.length === 0
										? 0
										: Math.min(at, found.length - 1) + 1,
									locale,
								),
								formatNumber(found.length, locale),
							)}
						</span>
						<ToolButton
							disabled={found.length === 0}
							icon='chevron-up'
							label={texts.previousFound}
							onClick={() => go(-1)}
						/>
						<ToolButton
							disabled={found.length === 0}
							icon='chevron-down'
							label={texts.nextFound}
							onClick={() => go(1)}
						/>
					</>
				)}
			</div>
		</>
	);
};
