import {
	Alert,
	Button,
	Field,
	FormDialog,
	Input,
	SegmentedControl,
	Select,
	Textarea,
	toast,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { draftOf } from '../../store/config.store.ts';
import { loadSecretsAtom, secretsAtom } from '../secrets/secrets.store.ts';
import { NEW_SECRET, secretAskAtom } from '../variables/variables.store.ts';
import {
	addOwnServersAtom,
	changeServerAtom,
	claudeFolderAtom,
} from './claude.store.ts';
import styles from './Claude.module.css';
import {
	givenNames,
	readServers,
	type ServerForm,
	serverOf,
	serverText,
	type ServerVariable,
} from './servers.model.ts';

/** Where a server is added: a scope of Claude, or only the agents of the app. */
type Place = 'local' | 'own' | 'project' | 'user';

const KINDS = ['stdio', 'http', 'sse'] as const;

const EMPTY: ServerForm = {
	args: '',
	command: '',
	kind: 'stdio',
	name: '',
	url: '',
	variables: [],
};

export interface ServerDialogProps {
	onClose: () => void;
	/** The program that gives a server its secrets. */
	runner: string;
}

/**
 * The form of a server: written, or pasted as its author publishes it. What will be
 * run is shown whole before anything is added, and nothing is started.
 *
 * @param props - server dialog props
 *
 * @returns server dialog
 */
export const ServerDialog = ({ onClose, runner }: ServerDialogProps) => {
	const texts = useAppTexts().claude;
	const folder = useAtomValue(claudeFolderAtom);
	const known = useAtomValue(draftOf('agents'))?.agents.servers ?? {};
	const secrets = useAtomValue(secretsAtom);
	const loadSecrets = useSetAtom(loadSecretsAtom);
	const askSecret = useSetAtom(secretAskAtom);
	const change = useSetAtom(changeServerAtom);
	const addOwn = useSetAtom(addOwnServersAtom);
	const [way, setWay] = useState<'form' | 'paste'>('form');
	const [form, setForm] = useState(EMPTY);
	const [pasted, setPasted] = useState('');
	const [place, setPlace] = useState<Place>(folder ? 'local' : 'user');

	useEffect(() => {
		void loadSecrets();
	}, [loadSecrets]);

	const write = (next: Partial<ServerForm>) =>
		setForm((held) => ({ ...held, ...next }));
	const setVariable = (id: string, next: Partial<ServerVariable>) =>
		setForm((held) => ({
			...held,
			variables: held.variables.map((variable) =>
				variable.id === id ? { ...variable, ...next } : variable,
			),
		}));
	const made =
		way === 'paste'
			? readServers(pasted, form.name.trim())
			: serverOf({ ...form, name: form.name.trim() }, runner);
	const servers =
		typeof made === 'string' ? [] : Array.isArray(made) ? made : [made];
	const isStdio = form.kind === 'stdio';
	// a command gets a secret only when the person said that commands may have it
	const usable = (secrets ?? []).filter(({ allowRun }) => allowRun);
	const keepsValues = servers.some(({ server }) => {
		const held = {
			...(server.env as object),
			...(server.headers as object),
		};

		return Object.values(held).some(
			(value) => value !== '' && !String(value).startsWith('${'),
		);
	});

	const submit = async () => {
		if (typeof made === 'string') throw new Error(texts.problems[made]);

		if (place === 'own') {
			const taken = servers.find(({ name }) => name in known);

			if (taken) throw new Error(texts.taken(taken.name));

			await addOwn(
				Object.fromEntries(
					servers.map(({ name, server }) => [name, server]),
				),
			);
		} else {
			// one after the other: Claude writes them all in one file
			for (const { name, server } of servers)
				await change({ name, scope: place, server, type: 'add' });
		}

		toast(texts.added(servers.map(({ name }) => name).join(', ')), {
			tone: 'success',
		});
	};

	return (
		<FormDialog
			isDirty={form !== EMPTY || pasted !== ''}
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={submit}
			open
			submitLabel={texts.addNow}
			title={texts.add}
		>
			<div className={styles.form}>
				<SegmentedControl
					aria-label={texts.way}
					onValueChange={setWay}
					options={[
						{ label: texts.ways.form, value: 'form' },
						{ label: texts.ways.paste, value: 'paste' },
					]}
					value={way}
				/>
				<Field
					hint={texts.nameHint}
					label={texts.name}
					optional={way === 'paste'}
					required={way === 'form'}
				>
					<Input
						onChange={(event) =>
							write({ name: event.target.value })
						}
						required={way === 'form'}
						spellCheck={false}
						value={form.name}
					/>
				</Field>
				{way === 'paste' && (
					<Field hint={texts.jsonHint} label={texts.json} required>
						<Textarea
							className={styles.mono}
							onChange={(event) => setPasted(event.target.value)}
							placeholder='{ "mcpServers": { … } }'
							required
							rows={8}
							spellCheck={false}
							value={pasted}
						/>
					</Field>
				)}
				{way === 'form' && (
					<>
						<Field label={texts.kind}>
							<Select
								onChange={(event) =>
									write({
										kind: event.target
											.value as ServerForm['kind'],
									})
								}
								options={KINDS.map((kind) => ({
									label: texts.kinds[kind],
									value: kind,
								}))}
								value={form.kind}
							/>
						</Field>
						{isStdio && (
							<>
								<Field label={texts.command} required>
									<Input
										className={styles.mono}
										onChange={(event) =>
											write({
												command: event.target.value,
											})
										}
										placeholder='npx'
										required
										spellCheck={false}
										value={form.command}
									/>
								</Field>
								<Field
									hint={texts.argsHint}
									label={texts.args}
									optional
								>
									<Textarea
										className={styles.mono}
										onChange={(event) =>
											write({ args: event.target.value })
										}
										rows={3}
										spellCheck={false}
										value={form.args}
									/>
								</Field>
							</>
						)}
						{!isStdio && (
							<Field label={texts.url} required>
								<Input
									className={styles.mono}
									onChange={(event) =>
										write({ url: event.target.value })
									}
									placeholder='https://'
									required
									spellCheck={false}
									value={form.url}
								/>
							</Field>
						)}
						<fieldset className={styles.variables}>
							<legend>
								{isStdio ? texts.variables : texts.headers}
							</legend>
							{form.variables.map((variable, index) => (
								<div
									className={styles.variable}
									key={variable.id}
								>
									<Input
										aria-label={texts.variableName(
											index + 1,
										)}
										onChange={(event) =>
											setVariable(variable.id, {
												name: event.target.value,
											})
										}
										placeholder={
											isStdio
												? 'API_TOKEN'
												: 'Authorization'
										}
										spellCheck={false}
										value={variable.name}
									/>
									{isStdio && (
										<Select
											aria-label={texts.variableFrom(
												index + 1,
											)}
											onChange={(event) =>
												setVariable(variable.id, {
													secret: event.target.value,
												})
											}
											options={[
												{
													label: texts.written,
													value: '',
												},
												...usable.map(({ name }) => ({
													label: texts.secret(name),
													value: name,
												})),
											]}
											truncate
											value={variable.secret}
										/>
									)}
									{(!isStdio || !variable.secret) && (
										<Input
											aria-label={texts.variableValue(
												index + 1,
											)}
											autoComplete='off'
											onChange={(event) =>
												setVariable(variable.id, {
													value: event.target.value,
												})
											}
											type='password'
											value={variable.value}
										/>
									)}
									<Button
										iconOnly
										icon='trash'
										onClick={() =>
											write({
												variables:
													form.variables.filter(
														({ id }) =>
															id !== variable.id,
													),
											})
										}
										size='sm'
										variant='ghost'
									>
										{texts.variableRemove(index + 1)}
									</Button>
								</div>
							))}
							<div className={styles.actions}>
								<Button
									icon='plus'
									onClick={() =>
										write({
											variables: [
												...form.variables,
												{
													id: crypto.randomUUID(),
													name: '',
													secret: '',
													value: '',
												},
											],
										})
									}
									size='sm'
									variant='ghost'
								>
									{texts.variableAdd}
								</Button>
								{isStdio && (
									<Button
										icon='key'
										onClick={() =>
											askSecret({
												isNew: true,
												secret: {
													...NEW_SECRET,
													allowRun: true,
												},
											})
										}
										size='sm'
										variant='ghost'
									>
										{texts.secretNew}
									</Button>
								)}
							</div>
						</fieldset>
					</>
				)}
				<Field hint={texts.placeHints[place]} label={texts.where}>
					<Select
						onChange={(event) =>
							setPlace(event.target.value as Place)
						}
						options={[
							...(folder
								? [
										{
											label: texts.scopes.local,
											value: 'local',
										},
										{
											label: texts.scopes.project,
											value: 'project',
										},
									]
								: []),
							{ label: texts.scopes.user, value: 'user' },
							{ label: texts.scopes.vektora, value: 'own' },
						]}
						value={place}
					/>
				</Field>
				{keepsValues && (
					<Alert tone='warning'>{texts.keepsValues}</Alert>
				)}
				{servers.length > 0 && (
					<div className={styles.preview}>
						<span>
							{texts.preview(
								texts.scopes[
									place === 'own' ? 'vektora' : place
								],
							)}
						</span>
						{servers.map(({ name, server }) => (
							<div key={name}>
								<strong>{name}</strong>
								<code className={styles.target}>
									{serverText(server)}
								</code>
								{givenNames(server).length > 0 && (
									<span className={styles.note}>
										{texts.given(
											givenNames(server).join(', '),
										)}
									</span>
								)}
							</div>
						))}
					</div>
				)}
			</div>
		</FormDialog>
	);
};
