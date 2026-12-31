import { errorWords } from '../../ipc/error-words.ts';
import {
	Button,
	Field,
	FormDialog,
	Input,
	NumberInput,
	Select,
	toast,
} from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Flow } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configOf } from '../../store/config.store.ts';
import { CLAUDE } from '../agents/agents.model.ts';
import { providerTakes } from './flow.model.ts';
import styles from './flow-dialogs.module.css';

interface FlowDialogProps {
	flow: Flow;
	onClose: () => void;
	onSave: (flow: Flow) => Promise<unknown>;
}

/**
 * The settings of a flow: its name, the folder its agents work in, what its steps
 * run with unless they say otherwise, and when it is done.
 *
 * @param props - flow dialog props
 *
 * @returns flow dialog
 */
export const FlowDialog = ({ flow, onClose, onSave }: FlowDialogProps) => {
	const texts = useAppTexts().flows.flow;
	const config = useAtomValue(configOf('providers'));
	const [draft, setDraft] = useState(flow);
	const change = (part: Partial<Flow>) =>
		setDraft((before) => ({ ...before, ...part }));
	const provider = config?.providers.find(({ id }) => id === CLAUDE);
	const usual = { label: texts.defaultChoice, value: '' };

	return (
		<FormDialog
			isDirty={draft !== flow}
			onOpenChange={(open) => !open && onClose()}
			onSubmit={async () => {
				await onSave({
					...draft,
					folder: draft.folder.trim(),
					name: draft.name.trim() || flow.name,
				});
				onClose();
			}}
			open
			submitLabel={texts.save}
			title={texts.title}
		>
			<Field label={texts.name} required>
				<Input
					name='name'
					onChange={(event) => change({ name: event.target.value })}
					required
					value={draft.name}
				/>
			</Field>
			<Field hint={texts.folderHint} label={texts.folder} required>
				<div className={styles.folder}>
					<Input
						name='folder'
						onChange={(event) =>
							change({ folder: event.target.value })
						}
						required
						value={draft.folder}
					/>
					<Button
						icon='folder'
						onClick={() =>
							void ipc()
								.folderPick()
								.then((folder) => folder && change({ folder }))
								.catch((error: unknown) =>
									toast(errorWords(error), {
										tone: 'danger',
									}),
								)
						}
						variant='outlined'
					>
						{texts.browse}
					</Button>
				</div>
			</Field>
			<div className={styles.pair}>
				<Field label={texts.model}>
					<Select
						disabled={!providerTakes(provider, 'model')}
						name='model'
						onChange={(event) =>
							change({ model: event.target.value })
						}
						options={[
							usual,
							...(provider?.models ?? []).map((model) => ({
								label: model,
								value: model,
							})),
						]}
						value={draft.model}
					/>
				</Field>
				<Field label={texts.effort}>
					<Select
						disabled={!providerTakes(provider, 'effort')}
						name='effort'
						onChange={(event) =>
							change({ effort: event.target.value })
						}
						options={[
							usual,
							...(provider?.efforts ?? []).map((effort) => ({
								label: effort,
								value: effort,
							})),
						]}
						value={draft.effort}
					/>
				</Field>
			</div>
			<div className={styles.pair}>
				<Field label={texts.finish}>
					<Select
						name='finish'
						onChange={(event) =>
							change({
								finish: event.target.value as Flow['finish'],
							})
						}
						options={[
							{ label: texts.finishSteps, value: 'steps' },
							{
								label: texts.finishCommandChoice,
								value: 'command',
							},
							{ label: texts.finishConfirm, value: 'confirm' },
						]}
						value={draft.finish}
					/>
				</Field>
				<Field label={texts.maxRounds}>
					<NumberInput
						max={50}
						min={1}
						name='maxRounds'
						onValueChange={(maxRounds) => {
							if (maxRounds !== null) change({ maxRounds });
						}}
						value={draft.maxRounds}
					/>
				</Field>
			</div>
			{draft.finish === 'command' && (
				<Field label={texts.finishCommand} required>
					<Input
						name='finishCommand'
						onChange={(event) =>
							change({ finishCommand: event.target.value })
						}
						placeholder='bun run build'
						required
						value={draft.finishCommand}
					/>
				</Field>
			)}
		</FormDialog>
	);
};
