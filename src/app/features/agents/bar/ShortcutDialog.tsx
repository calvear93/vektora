import {
	Button,
	Field,
	FormDialog,
	Input,
	SegmentedControl,
	Select,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type AgentShortcut, type Harness } from '../../../ipc/ipc.model.ts';
import { LookMark } from '../../look/LookMark.tsx';
import { IconField } from '../../settings/LookFields.tsx';
import {
	harnessesAtom,
	shortcutDialogAtom,
	styleHarnessAtom,
} from '../agents.store.ts';
import {
	iconOfShortcut,
	nameOfText,
	readShortcuts,
	shortcutUse,
	type ShortcutUse,
	withUse,
} from './shortcuts.model.ts';
import styles from './ShortcutDialog.module.css';
import { tabConfigAtom } from '../../tab-config/tab-config.store.ts';

/** The choice of the list that lets any text be written. */
const OTHER = '';

interface ShortcutFormProps {
	harness: Harness;
	index: number | undefined;
	onClose: () => void;
}

const ShortcutForm = ({ harness, index, onClose }: ShortcutFormProps) => {
	const { shortcuts: texts } = useAppTexts();
	const styleHarness = useSetAtom(styleHarnessAtom);
	const openHarness = useSetAtom(tabConfigAtom);
	const { shortcuts } = harness;
	const current: AgentShortcut | undefined =
		index === undefined ? undefined : shortcuts[index];
	const commands = [
		...new Map(harness.commands.map((one) => [`/${one.name}`, one])),
	];
	const [command, setCommand] = useState(
		current
			? commands.some(([name]) => name === current.text)
				? current.text
				: OTHER
			: (commands[0]?.[0] ?? OTHER),
	);
	const [text, setText] = useState(current?.text ?? '');
	// a command that expects something more is left written, until the person says
	const [chosen, setChosen] = useState(current && shortcutUse(current));
	const use =
		chosen ??
		(commands.find(([name]) => name === command)?.[1].argumentHint
			? 'draft'
			: 'send');
	const [label, setLabel] = useState(current?.label ?? '');
	const written = command || text;

	const submit = async (data: FormData) => {
		const [shortcut] = readShortcuts(
			JSON.stringify([
				{
					icon: String(data.get('icon') ?? ''),
					...withUse(use),
					label,
					text: written,
				},
			]),
		);

		if (shortcut)
			await styleHarness({
				id: harness.id,
				look: {
					shortcuts:
						index === undefined
							? [...shortcuts, shortcut]
							: shortcuts.with(index, shortcut),
				},
			});
		onClose();
	};

	return (
		<FormDialog
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={submit}
			open
			submitLabel={current ? texts.save : texts.add}
			title={current ? texts.edit : texts.add}
		>
			<div className={styles.form}>
				<p className={styles.of}>{texts.of(harness.name)}</p>
				{commands.length > 0 && (
					<Field label={texts.command}>
						<Select
							onChange={(event) => setCommand(event.target.value)}
							options={[
								...commands.map(([name]) => ({
									label: name,
									value: name,
								})),
								{ label: texts.other, value: OTHER },
							]}
							value={command}
						/>
					</Field>
				)}
				{command === OTHER && (
					<Field hint={texts.textHint} label={texts.text} required>
						<Input
							onChange={(event) => setText(event.target.value)}
							required
							value={text}
						/>
					</Field>
				)}
				<Field label={texts.name} optional>
					<Input
						maxLength={40}
						name='label'
						onChange={(event) => setLabel(event.target.value)}
						placeholder={nameOfText(written)}
						value={label}
					/>
				</Field>
				<IconField
					automatic={
						<LookMark
							icon={iconOfShortcut({
								icon: '',
								label,
								text: written,
							})}
						/>
					}
					label={texts.icon}
					value={current?.icon ?? ''}
				/>
				<SegmentedControl
					legend={texts.when}
					onValueChange={(value) => setChosen(value as ShortcutUse)}
					options={[
						{ label: texts.send, value: 'send' },
						{ label: texts.ask, value: 'ask' },
						{ label: texts.draft, value: 'draft' },
					]}
					size='sm'
					value={use}
				/>
				<Button
					className={styles.all}
					icon='list'
					onClick={() => {
						onClose();
						openHarness({ harnessId: harness.id, part: 'shortcuts' });
					}}
					size='sm'
					variant='ghost'
				>
					{texts.all}
				</Button>
			</div>
		</FormDialog>
	);
};

/**
 * Where a shortcut of the bar of an agent is written: what it writes, how it is called,
 * and whether it is sent or left for the person to complete.
 *
 * @returns shortcut dialog
 */
export const ShortcutDialog = () => {
	const [target, setTarget] = useAtom(shortcutDialogAtom);
	const harness = useAtomValue(harnessesAtom)?.find(
		({ id }) => id === target?.harnessId,
	);

	return (
		target &&
		harness && (
			<ShortcutForm
				harness={harness}
				index={target.index}
				onClose={() => setTarget(null)}
			/>
		)
	);
};
