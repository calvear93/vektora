import { Button, Checkbox, Icon, Select } from '#libs/ui-core';
import { useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { useSortable } from '../../sortable/sortable.hook.ts';
import { TemplateField } from '../code/TemplateField.tsx';
import { CommitInput } from './CommitInput.tsx';
import { type TemplateContext } from './template.model.ts';
import styles from './PairsTable.module.css';

/** A row of a table of names and values. */
export interface Pair {
	name: string;
	value: string;
	/** Whether its value is the path of a file. */
	isFile?: boolean;
	isOff?: boolean;
	/** What it is for. */
	note?: string;
}

export interface PairsTableProps {
	context: TemplateContext;
	/** What the table is of, for who cannot see it. */
	label: string;
	rows: readonly Pair[];
	/** Whether a row may be left out of what is sent. */
	canTurnOff?: boolean;
	/** Whether a value may be a file. */
	hasFiles?: boolean;
	readOnly?: boolean;
	/** The names to offer. */
	words?: readonly string[];
	/** A row that changes; past the last one, a new one. With nothing, it goes away. */
	onChange: (at: number, row: Pair | null) => void;
	/** Says what a row is for; without it, the table does not ask. */
	onNote?: (name: string, note: string) => void;
	/** Puts the rows in another order: the place each one had. */
	onOrder?: (order: number[]) => void;
}

/**
 * What tells each row from the others while they are written, moved and taken away:
 * their names change with every key.
 */
const useRowIds = (count: number) => {
	const [ids, setIds] = useState<readonly string[]>([]);

	if (ids.length < count)
		setIds([
			...ids,
			...Array.from({ length: count - ids.length }, () =>
				crypto.randomUUID(),
			),
		]);

	return [ids.slice(0, count), setIds] as const;
};

/**
 * Names and their values, one to a row, and an empty row at the end to go on. Rows are
 * put in order by their handle, left out with their box, and told what they are for.
 *
 * @param props - pairs table props
 *
 * @returns pairs table
 */
export const PairsTable = ({
	canTurnOff = false,
	context,
	hasFiles = false,
	label,
	onChange,
	onNote,
	onOrder,
	readOnly = false,
	rows,
	words,
}: PairsTableProps) => {
	const app = useAppTexts();
	const texts = app.http.pairs;
	const shown: Pair[] = readOnly
		? [...rows]
		: [...rows, { name: '', value: '' }];
	const [ids, setIds] = useRowIds(shown.length);
	const canOrder = Boolean(onOrder) && !readOnly && rows.length > 1;
	const { column, handle, item, order } = useSortable(
		ids.slice(0, rows.length),
		(next) => {
			onOrder?.(next.map((id) => ids.indexOf(id)));
			setIds([...next, ...ids.slice(rows.length)]);
		},
	);

	return (
		<div
			aria-label={label}
			className={styles.table}
			data-files={hasFiles || undefined}
			data-notes={onNote ? '' : undefined}
			role='group'
			{...column}
		>
			<div aria-hidden className={styles.head}>
				<span />
				<span>{texts.namePlaceholder}</span>
				{hasFiles && <span />}
				<span>{texts.valuePlaceholder}</span>
				{onNote && <span>{app.api.description}</span>}
				<span />
			</div>
			{[...order, ...ids.slice(rows.length)].map((id) => {
				const at = ids.indexOf(id);
				const row = shown[at];

				// one that was just taken away
				if (!row) return null;

				const isNew = at === rows.length;
				const named = row.name || String(at + 1);
				const change = (next: Partial<Pair>) =>
					onChange(at, { ...row, ...next });

				return (
					<div
						className={styles.row}
						data-off={row.isOff || undefined}
						key={id}
						{...(isNew ? {} : item(id))}
					>
						<span className={styles.lead}>
							{canOrder && !isNew && (
								<button
									aria-label={app.api.moveRow(named)}
									title={app.api.moveRow(named)}
									className={styles.grip}
									type='button'
									{...handle(id)}
								>
									<Icon name='grip' size='sm' />
								</button>
							)}
							{canTurnOff && !isNew && (
								<Checkbox
									aria-label={texts.send(named)}
									checked={!row.isOff}
									disabled={readOnly}
									onChange={(event) =>
										change({ isOff: !event.target.checked })
									}
									size='sm'
								/>
							)}
						</span>
						<TemplateField
							context={context}
							label={texts.name(label, at + 1)}
							onChange={(name) => change({ name })}
							placeholder={texts.namePlaceholder}
							readOnly={readOnly}
							value={row.name}
							words={words}
						/>
						{hasFiles && (
							<Select
								aria-label={texts.kind(named)}
								disabled={isNew || readOnly}
								onChange={(event) =>
									change({
										isFile: event.target.value === 'file',
									})
								}
								options={[
									{ label: texts.text, value: 'text' },
									{ label: texts.file, value: 'file' },
								]}
								size='sm'
								value={row.isFile ? 'file' : 'text'}
							/>
						)}
						<TemplateField
							context={context}
							label={texts.value(label, at + 1)}
							onChange={(value) => change({ value })}
							placeholder={
								row.isFile
									? texts.pathPlaceholder
									: texts.valuePlaceholder
							}
							readOnly={readOnly}
							value={row.value}
						/>
						{onNote && (
							<CommitInput
								aria-label={`${app.api.description}: ${named}`}
								disabled={isNew || row.name === ''}
								onCommit={(note) => onNote(row.name, note)}
								placeholder={
									isNew ? undefined : app.api.description
								}
								readOnly={readOnly}
								size='sm'
								value={row.note ?? ''}
							/>
						)}
						<Button
							className={styles.remove}
							data-new={isNew || undefined}
							disabled={isNew || readOnly}
							icon='trash'
							iconOnly
							onClick={() => {
								setIds(ids.filter((other) => other !== id));
								onChange(at, null);
							}}
							size='sm'
							variant='ghost'
						>
							{texts.remove(named)}
						</Button>
					</div>
				);
			})}
		</div>
	);
};
