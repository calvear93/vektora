import { errorWords } from '../../ipc/error-words.ts';
import {
	Button,
	Field,
	FormDialog,
	Input,
	Select,
	Textarea,
	toast,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configOf } from '../../store/config.store.ts';
import { MAIN_ACCOUNT } from '../claude/accounts/accounts.model.ts';
import { accountsAtom } from '../claude/accounts/accounts.store.ts';
import { makesFolder } from './agents.model.ts';
import {
	addHarnessFolderAtom,
	createAgentAtom,
	harnessesAtom,
} from './agents.store.ts';

interface NewAgentDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** Called once it is created: its session is open in a tab. */
	onCreated?: () => void;
}

/**
 * Creates an agent: the person chooses how (a strategy of the settings), names it
 * and says what it is for; the AI tool does the rest in a tab of its own.
 *
 * @param props - new agent dialog props
 *
 * @returns new agent dialog
 */
export const NewAgentDialog = ({
	onCreated,
	onOpenChange,
	open,
}: NewAgentDialogProps) => {
	const { accounts: accountTexts, newAgent: texts } = useAppTexts();
	const accounts = useAtomValue(accountsAtom);
	const config = useAtomValue(configOf('harnessRoots', 'strategies'));
	const createAgent = useSetAtom(createAgentAtom);
	const addFolder = useSetAtom(addHarnessFolderAtom);
	const strategies = (config?.strategies ?? []).filter(
		(strategy) => !strategy.disabled,
	);
	const harnesses = useAtomValue(harnessesAtom) ?? [];
	// a folder that is a harness itself is no place for another one
	const roots = (config?.harnessRoots ?? []).filter(
		({ path }) =>
			!harnesses.some(({ isRoot, root }) => isRoot && root === path),
	);
	const [strategyId, setStrategyId] = useState('');
	const strategy =
		strategies.find(({ id }) => id === strategyId) ?? strategies.at(0);
	const needsFolder = strategy !== undefined && makesFolder(strategy);

	return (
		<FormDialog
			description={texts.description}
			onOpenChange={onOpenChange}
			onSubmit={async (data) => {
				const text = (name: string) =>
					String(data.get(name) ?? '').trim();
				const root = roots[Number(text('root'))];

				await createAgent(
					{
						strategyId: strategy?.id ?? '',
						description: text('description'),
						name: text('name'),
						pattern: root?.pattern ?? '',
						root: root?.path ?? '',
					},
					text('account') || undefined,
				);
				onOpenChange(false);
				onCreated?.();
			}}
			open={open}
			submitLabel={texts.create}
			title={texts.title}
		>
			<Field hint={strategy?.description} label={texts.strategy}>
				<Select
					name='strategy'
					onChange={(event) => setStrategyId(event.target.value)}
					options={strategies.map(({ id, label }) => ({
						label,
						value: id,
					}))}
					value={strategy?.id ?? ''}
				/>
			</Field>
			{accounts.length > 0 && (
				<Field label={accountTexts.account}>
					<Select
						name='account'
						options={[
							{ label: accountTexts.main, value: MAIN_ACCOUNT },
							...accounts.map(({ id, label }) => ({
								label,
								value: id,
							})),
						]}
					/>
				</Field>
			)}
			<Field label={texts.name} required={needsFolder}>
				<Input name='name' required={needsFolder} />
			</Field>
			<Field hint={texts.purposeHint} label={texts.purpose} required>
				<Textarea
					data-takes-files
					name='description'
					required
					rows={4}
				/>
			</Field>
			{needsFolder && (
				<Field
					hint={
						roots.length === 0 ? texts.noFolders : texts.folderHint
					}
					label={texts.folder}
					required
				>
					<Select
						disabled={roots.length === 0}
						name='root'
						options={roots.map(({ path, pattern }, index) => ({
							label: pattern ? `${path} (${pattern})` : path,
							value: String(index),
						}))}
						required
					/>
				</Field>
			)}
			{needsFolder && (
				<Button
					icon='folder'
					onClick={() =>
						void addFolder().catch((error: unknown) =>
							toast(errorWords(error), { tone: 'danger' }),
						)
					}
					size='sm'
					variant='outlined'
				>
					{texts.browse}
				</Button>
			)}
		</FormDialog>
	);
};
