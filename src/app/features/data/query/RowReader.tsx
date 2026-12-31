import { Button, Icon, SegmentedControl, toast } from '#libs/ui-core';
import { useAtom, useAtomValue } from 'jotai';
import { useEffect, useRef } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type DbCell, type DbColumn } from '../../../ipc/ipc.model.ts';
import { configOf } from '../../../store/config.store.ts';
import { isCut, toRead } from '../cells.model.ts';
import { readerViewAtom } from '../data.store.ts';
import { type Source } from './source.model.ts';
import styles from './ResultGrid.module.css';

/** The mark of a column that is the key of its table, or points at another one. */
export const ColumnMark = ({ of }: { of: Source['columns'][number] }) =>
	of && (of.isKey || of.target) ? (
		<Icon
			className={styles.mark}
			name={of.isKey ? 'key' : 'link'}
			size='sm'
		/>
	) : null;

export interface RowReaderProps {
	/** The column of the current cell. */
	at: number;
	columns: readonly DbColumn[];
	/** Its place in the result, from 1. */
	number: number;
	row: readonly DbCell[];
	source: Source | undefined;
	onClose: () => void;
	/** Goes to the row a value points at; nothing for one that points at none. */
	followOf: (column: number) => (() => void) | undefined;
}

const Value = ({ cell }: { cell: DbCell | undefined }) => {
	const none = useAtomValue(configOf('data'))?.data.nullText ?? 'NULL';

	return cell === null || cell === undefined ? (
		<i>{none}</i>
	) : (
		toRead(cell).text
	);
};

/**
 * What a cell has no room for, beside the rows: its value whole, or all of its row.
 *
 * @param props - row reader props
 *
 * @returns row reader
 */
export const RowReader = ({
	at,
	columns,
	followOf,
	number,
	onClose,
	row,
	source,
}: RowReaderProps) => {
	const texts = useAppTexts().data.grid;
	const [view, setView] = useAtom(readerViewAtom);
	const current = useRef<HTMLDivElement>(null);
	const cell = row[at];
	const column = columns[at]?.name ?? '';
	const isRow = view === 'row';

	useEffect(() => {
		current.current?.scrollIntoView({ block: 'nearest' });
	}, [at, isRow]);

	return (
		<aside
			aria-label={isRow ? texts.rowOf(number) : texts.value(column)}
			className={styles.reader}
		>
			<header>
				<SegmentedControl
					aria-label={texts.readerView}
					onValueChange={setView}
					options={[
						{ label: texts.readerViews.value, value: 'value' },
						{ label: texts.readerViews.row, value: 'row' },
					]}
					size='sm'
					value={view}
				/>
				<span className={styles.space} />
				<Button
					icon='copy'
					iconOnly
					onClick={() => {
						void navigator.clipboard.writeText(toRead(cell).text);
						toast(texts.copied, { tone: 'success' });
					}}
					size='sm'
					variant='ghost'
				>
					{texts.copyValue}
				</Button>
				<Button
					icon='close'
					iconOnly
					onClick={onClose}
					size='sm'
					variant='ghost'
				>
					{texts.closeValue}
				</Button>
			</header>
			{isRow ? (
				// it scrolls with the arrows
				// eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
				<div className={styles.fields} tabIndex={0}>
					{columns.map(({ name }, index) => {
						const follow = followOf(index);
						const target = source?.columns[index]?.target;

						return (
							<div
								data-current={index === at || undefined}
								// two columns of a result may have the same name
								key={index}
								ref={index === at ? current : undefined}
							>
								<strong>
									<ColumnMark of={source?.columns[index]} />
									{name}
								</strong>
								<span>
									<Value cell={row[index]} />
								</span>
								{follow && target && (
									<Button
										icon='arrow-right'
										iconOnly
										onClick={follow}
										size='sm'
										variant='ghost'
									>
										{texts.follow(target.table)}
									</Button>
								)}
							</div>
						);
					})}
				</div>
			) : (
				<>
					<strong className={styles.of}>
						<ColumnMark of={source?.columns[at]} />
						{column}
					</strong>
					{isCut(cell) && (
						<p>{texts.cut((cell as { size: number }).size)}</p>
					)}
					{/* it scrolls with the arrows */}
					{/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
					<pre tabIndex={0}>
						<Value cell={cell} />
					</pre>
				</>
			)}
		</aside>
	);
};
