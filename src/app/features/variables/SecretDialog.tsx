import {
	Field,
	FormDialog,
	Input,
	Switch,
	Textarea,
	toast,
} from '#libs/ui-core';
import { useAtom, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { parseHosts, secretProblem } from '../secrets/secrets.model.ts';
import { loadSecretsAtom } from '../secrets/secrets.store.ts';
import { secretAskAtom } from './variables.store.ts';
import styles from './VariablesDialog.module.css';

/**
 * The form of a secret, wherever it is asked for. Its value is written here and never
 * shown again.
 *
 * @returns the form while it is open
 */
export const SecretDialog = () => {
	const texts = useAppTexts().secrets;
	const [ask, setAsk] = useAtom(secretAskAtom);
	const load = useSetAtom(loadSecretsAtom);

	if (!ask) return null;

	const { isNew } = ask;

	const submit = async (data: FormData) => {
		const text = (name: string) => String(data.get(name) ?? '');
		const name = isNew
			? text('name').trim().toUpperCase()
			: ask.secret.name;
		const hosts = parseHosts(text('hosts'));
		// a value is kept as it was typed, spaces and all
		const value = text('value');
		const wrong = secretProblem({ hosts, isNew, name, value });

		if (wrong) throw new Error(texts.problems[wrong]);

		await ipc().secrets.save(
			{
				allowedHosts: hosts,
				allowRun: data.get('allowRun') !== null,
				name,
				note: text('note').trim(),
			},
			value === '' ? undefined : value,
		);
		setAsk(null);
		toast(texts.saved(name), { tone: 'success' });
		await load();
	};

	return (
		<FormDialog
			onOpenChange={(isOpen) => {
				if (!isOpen) setAsk(null);
			}}
			onSubmit={submit}
			open
			title={isNew ? texts.addTitle : texts.editTitle(ask.secret.name)}
		>
			<div className={styles.form}>
				{isNew && (
					<Field hint={texts.nameHint} label={texts.name} required>
						<Input
							autoCapitalize='characters'
							defaultValue={ask.secret.name}
							name='name'
							required
							spellCheck={false}
						/>
					</Field>
				)}
				<Field
					hint={isNew ? texts.valueHint : texts.valueKeepHint}
					label={texts.value}
					optional={!isNew}
					required={isNew}
				>
					<Input
						autoComplete='new-password'
						name='value'
						required={isNew}
						spellCheck={false}
						type='password'
					/>
				</Field>
				<Field hint={texts.hostsHint} label={texts.hosts} required>
					<Textarea
						defaultValue={ask.secret.allowedHosts.join('\n')}
						name='hosts'
						required
						rows={3}
						spellCheck={false}
					/>
				</Field>
				<Field label={texts.note} optional>
					<Input defaultValue={ask.secret.note} name='note' />
				</Field>
				<Switch
					defaultChecked={ask.secret.allowRun}
					description={texts.allowRunHint}
					name='allowRun'
				>
					{texts.allowRun}
				</Switch>
			</div>
		</FormDialog>
	);
};
