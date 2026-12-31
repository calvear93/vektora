import {
	Field,
	FormDialog,
	Input,
	NumberInput,
	Select,
	Textarea,
} from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Flow, type FlowStep } from '../../ipc/ipc.model.ts';
import { configOf } from '../../store/config.store.ts';
import { CLAUDE, commandPrompt, commandsFor } from '../agents/agents.model.ts';
import { harnessesAtom } from '../agents/agents.store.ts';
import { earlierSteps, providerTakes, stepPreview } from './flow.model.ts';
import styles from './flow-dialogs.module.css';

interface StepDialogProps {
	flow: Flow;
	step: FlowStep;
	onClose: () => void;
	onSave: (step: FlowStep) => Promise<unknown>;
}

/**
 * Configures a step of a flow: who runs it and with what, when it is done, and
 * what happens when it fails. Shown only while the flow is not running.
 *
 * @param props - step dialog props
 *
 * @returns step dialog
 */

export const StepDialog = ({
	flow,
	onClose,
	onSave,
	step,
}: StepDialogProps) => {
	const texts = useAppTexts().flows;
	const config = useAtomValue(configOf('providers'));
	const harnesses = useAtomValue(harnessesAtom) ?? [];
	const [draft, setDraft] = useState(step);
	const change = (part: Partial<FlowStep>) =>
		setDraft((before) => ({ ...before, ...part }));
	const provider = config?.providers.find(({ id }) => id === CLAUDE);
	const harness = harnesses.find(({ id }) => id === draft.harness);
	const commands = harness ? commandsFor(harness, CLAUDE) : [];
	const earlier = earlierSteps(flow, step.id);
	const isAgent = draft.kind === 'agent';
	const label = texts.step;
	const inherit = { label: label.inherit, value: '' };
	const unsupported = (what: Parameters<typeof providerTakes>[1]) =>
		providerTakes(provider, what) ? undefined : label.unsupported;

	return (
		<FormDialog
			isDirty={draft !== step}
			onOpenChange={(open) => !open && onClose()}
			onSubmit={async () => {
				await onSave({
					...draft,
					name: draft.name.trim() || step.name,
				});
				onClose();
			}}
			open
			size='lg'
			submitLabel={label.save}
			title={label.title(step.name)}
		>
			<Field label={label.name} required>
				<Input
					name='name'
					onChange={(event) => change({ name: event.target.value })}
					required
					value={draft.name}
				/>
			</Field>
			{!isAgent && (
				<Field label={label.question}>
					<Textarea
						name='question'
						onChange={(event) =>
							change({ question: event.target.value })
						}
						rows={3}
						value={draft.question}
					/>
				</Field>
			)}
			{isAgent && (
				<>
					<h3 className={styles.heading}>{label.sectionAgent}</h3>
					<div className={styles.pair}>
						<Field label={label.harness}>
							<Select
								name='harness'
								onChange={(event) =>
									change({ harness: event.target.value })
								}
								options={[
									{ label: label.harnessNone, value: '' },
									...harnesses.map(({ id, name }) => ({
										label: name,
										value: id,
									})),
								]}
								value={harness ? draft.harness : ''}
							/>
						</Field>
						<Field label={label.command}>
							<Select
								disabled={commands.length === 0}
								name='command'
								onChange={(event) => {
									const command = commands.find(
										({ name }) =>
											name === event.target.value,
									);

									if (command)
										change({
											prompt: commandPrompt(
												command,
												'{goal}',
											),
										});
								}}
								options={[
									{ label: label.commandNone, value: '' },
									...commands.map(({ name }) => ({
										label: `/${name}`,
										value: name,
									})),
								]}
								value={
									commands.find(({ name }) =>
										draft.prompt.startsWith(`/${name}`),
									)?.name ?? ''
								}
							/>
						</Field>
					</div>
					<Field
						hint={label.promptHint}
						label={label.prompt}
						required
					>
						<Textarea
							data-takes-files
							name='prompt'
							onChange={(event) =>
								change({ prompt: event.target.value })
							}
							required
							rows={4}
							value={draft.prompt}
						/>
					</Field>
					<Field
						hint={label.instructionsHint}
						label={label.instructions}
					>
						<Textarea
							data-takes-files
							name='instructions'
							onChange={(event) =>
								change({ instructions: event.target.value })
							}
							rows={3}
							value={draft.instructions}
						/>
					</Field>
					<div className={styles.pair}>
						<Field hint={unsupported('model')} label={label.model}>
							<Select
								disabled={!providerTakes(provider, 'model')}
								name='model'
								onChange={(event) =>
									change({ model: event.target.value })
								}
								options={[
									inherit,
									...(provider?.models ?? []).map(
										(model) => ({
											label: model,
											value: model,
										}),
									),
								]}
								value={draft.model}
							/>
						</Field>
						<Field
							hint={unsupported('effort')}
							label={label.effort}
						>
							<Select
								disabled={!providerTakes(provider, 'effort')}
								name='effort'
								onChange={(event) =>
									change({ effort: event.target.value })
								}
								options={[
									inherit,
									...(provider?.efforts ?? []).map(
										(effort) => ({
											label: effort,
											value: effort,
										}),
									),
								]}
								value={draft.effort}
							/>
						</Field>
					</div>
					<div className={styles.triple}>
						<Field label={label.permissions}>
							<Select
								name='permissionMode'
								onChange={(event) =>
									change({
										permissionMode: event.target.value,
									})
								}
								options={[
									{ label: label.permissionsAsk, value: '' },
									{
										label: label.permissionsPlan,
										value: 'plan',
									},
									{
										label: label.permissionsAccept,
										value: 'acceptEdits',
									},
								]}
								value={draft.permissionMode}
							/>
						</Field>
						<Field label={label.runIn}>
							<Select
								name='runIn'
								onChange={(event) =>
									change({
										runIn: event.target
											.value as FlowStep['runIn'],
									})
								}
								options={[
									{ label: label.runInTab, value: 'tab' },
									{
										label: label.runInHeadless,
										value: 'headless',
									},
								]}
								value={draft.runIn}
							/>
						</Field>
						<Field label={label.timeout}>
							{/* a field that may be left empty while another number is
							    written: turned into 1 at every key, 45 came out 145 */}
							<NumberInput
								max={720}
								min={1}
								name='timeoutMinutes'
								onValueChange={(timeoutMinutes) => {
									if (timeoutMinutes !== null)
										change({ timeoutMinutes });
								}}
								value={draft.timeoutMinutes}
							/>
						</Field>
					</div>
					<Field
						hint={unsupported('tools') ?? label.toolsHint}
						label={label.tools}
					>
						<Input
							defaultValue={draft.allowedTools.join(', ')}
							disabled={!providerTakes(provider, 'tools')}
							name='allowedTools'
							onChange={(event) =>
								change({
									allowedTools: event.target.value
										.split(',')
										.map((tool) => tool.trim())
										.filter(Boolean),
								})
							}
							placeholder='Read, Grep, Bash(git diff:*)'
						/>
					</Field>
					<h3 className={styles.heading}>{label.sectionRules}</h3>
					<div className={styles.pair}>
						<Field label={label.done}>
							<Select
								name='done'
								onChange={(event) =>
									change({
										done: event.target
											.value as FlowStep['done'],
									})
								}
								options={[
									{ label: label.doneAgent, value: 'agent' },
									{
										label: label.doneCommand,
										value: 'command',
									},
									{
										label: label.doneConfirm,
										value: 'confirm',
									},
								]}
								value={draft.done}
							/>
						</Field>
						<Field label={label.onFail}>
							<Select
								name='onFail'
								onChange={(event) =>
									change({
										backTo:
											event.target.value === 'back'
												? draft.backTo ||
													(earlier.at(0)?.id ?? '')
												: '',
										onFail: event.target
											.value as FlowStep['onFail'],
									})
								}
								options={[
									{
										label: label.onFailNotify,
										value: 'notify',
									},
									{
										label: label.onFailRetry,
										value: 'retry',
									},
									{
										disabled: earlier.length === 0,
										label: label.onFailBack,
										value: 'back',
									},
								]}
								value={draft.onFail}
							/>
						</Field>
					</div>
					{draft.done === 'command' && (
						<Field
							hint={label.checkHint}
							label={label.check}
							required
						>
							<Input
								name='check'
								onChange={(event) =>
									change({ check: event.target.value })
								}
								placeholder='bun run test'
								required
								value={draft.check}
							/>
						</Field>
					)}
					{draft.onFail !== 'notify' && (
						<div className={styles.pair}>
							{draft.onFail === 'back' && (
								<Field label={label.backTo}>
									<Select
										name='backTo'
										onChange={(event) =>
											change({
												backTo: event.target.value,
											})
										}
										options={earlier.map(
											({ id, name }) => ({
												label: name,
												value: id,
											}),
										)}
										value={draft.backTo}
									/>
								</Field>
							)}
							<Field label={label.maxLoops}>
								<NumberInput
									max={20}
									min={1}
									name='maxLoops'
									onValueChange={(maxLoops) => {
										if (maxLoops !== null)
											change({ maxLoops });
									}}
									value={draft.maxLoops}
								/>
							</Field>
						</div>
					)}
					<div className={styles.preview}>
						<span>{label.will}</span>
						<code data-step-preview>
							{stepPreview(flow, draft, provider)}
						</code>
					</div>
				</>
			)}
		</FormDialog>
	);
};
