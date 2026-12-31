import { Button, Icon, Input, Popover, Select } from '#libs/ui-core';
import { useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type AgentShortcut } from '../../ipc/ipc.model.ts';
import {
	iconOfShortcut,
	shortcutUse,
	type ShortcutUse,
	withUse,
	nameOfText,
	SHORTCUTS_MAX,
} from '../agents/bar/shortcuts.model.ts';
import { LookMark } from '../look/LookMark.tsx';
import { IconPicker } from '../look/IconPicker.tsx';
import { useSortable } from '../sortable/sortable.hook.ts';
import styles from './ShortcutsField.module.css';

/** A shortcut in the form, told apart while it is written. */
interface Row extends AgentShortcut {
	id: string;
}

let lastRow = 0;

const rowOf = (shortcut: AgentShortcut): Row => ({
	...shortcut,
	id: String(++lastRow),
});

/**
 * The shortcuts of a harness in its form (`shortcuts`, as JSON): their order, their icon,
 * their name, what they write, and whether they send it.
 *
 * @param props - shortcuts field props
 * @param props.onChange - told of them as they change
 * @param props.value - the ones it starts from
 *
 * @returns shortcuts field
 */
export const ShortcutsField = ({
	onChange,
	value,
}: {
	value: readonly AgentShortcut[];
	onChange?: (shortcuts: AgentShortcut[]) => void;
}) => {
	const { look: lookTexts, shortcuts: texts, tabs } = useAppTexts();
	const [rows, keepRows] = useState(() => value.map(rowOf));
	const setRows = (next: Row[]) => {
		keepRows(next);
		onChange?.(next.map(({ id: _, ...row }) => row));
	};
	const { column, handle, item, order } = useSortable(
		rows.map(({ id }) => id),
		(ids) => setRows(ids.map((id) => rows.find((row) => row.id === id)!)),
	);
	const change = (id: string, next: Partial<AgentShortcut>) =>
		setRows(rows.map((row) => (row.id === id ? { ...row, ...next } : row)));

	return (
		<fieldset className={styles.root}>
			<legend>{texts.title}</legend>
			<p className={styles.hint}>{texts.titleHint}</p>
			<input
				name='shortcuts'
				type='hidden'
				value={JSON.stringify(rows.map(({ id: _, ...row }) => row))}
			/>
			{rows.length > 0 && (
				<ul className={styles.list} {...column}>
					{order.map((id) => {
						const row = rows.find((one) => one.id === id)!;
						const name = row.label || nameOfText(row.text);

						return (
							<li key={id} {...item(id)}>
								<button
									aria-label={texts.move(name)}
									title={texts.move(name)}
									className={styles.handle}
									type='button'
									{...handle(id)}
								>
									<Icon name='grip' size='sm' />
								</button>
								<Popover
									label={texts.icon}
									renderTrigger={(props) => (
										<button
											{...props}
											aria-label={lookTexts.choose(
												texts.icon,
												name,
											)}
											className={styles.icon}
											type='button'
										>
											<LookMark
												icon={iconOfShortcut(row)}
											/>
										</button>
									)}
								>
									<IconPicker
										automatic={tabs.automaticIcon}
										onChoose={(icon) =>
											change(id, { icon })
										}
										value={row.icon}
									/>
								</Popover>
								<Input
									aria-label={texts.name}
									maxLength={40}
									onChange={(event) =>
										change(id, {
											label: event.target.value,
										})
									}
									placeholder={
										nameOfText(row.text) || texts.name
									}
									size='sm'
									value={row.label}
								/>
								<Input
									aria-label={texts.command}
									onChange={(event) =>
										change(id, { text: event.target.value })
									}
									placeholder={texts.example}
									size='sm'
									value={row.text}
								/>
								<Select
									aria-label={texts.when}
									onChange={(event) =>
										change(
											id,
											withUse(
												event.target
													.value as ShortcutUse,
											),
										)
									}
									options={[
										{ label: texts.send, value: 'send' },
										{ label: texts.ask, value: 'ask' },
										{ label: texts.draft, value: 'draft' },
									]}
									size='sm'
									truncate
									value={shortcutUse(row)}
								/>
								<Button
									icon='trash'
									iconOnly
									onClick={() =>
										setRows(
											rows.filter((one) => one !== row),
										)
									}
									size='sm'
									variant='ghost'
								>
									{texts.removeOf(name)}
								</Button>
							</li>
						);
					})}
				</ul>
			)}
			{rows.length < SHORTCUTS_MAX && (
				<Button
					className={styles.add}
					icon='plus'
					onClick={() =>
						setRows([
							...rows,
							rowOf({
								asksFirst: false,
								icon: '',
								isDraft: false,
								label: '',
								text: '',
							}),
						])
					}
					size='sm'
					variant='outlined'
				>
					{texts.add}
				</Button>
			)}
		</fieldset>
	);
};
