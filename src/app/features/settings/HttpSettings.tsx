import {
	Alert,
	Button,
	Select,
	SettingsGroup,
	SettingsRow,
	useConfirm,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type HttpConfig, type HttpEnvironment } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { draftOf, onSettledAtom, updateDraftAtom } from '../../store/config.store.ts';
import { ListPager } from '../lists/ListPager.tsx';
import { usePages } from '../lists/pages.hook.ts';
import {
	forgetUnnamedAtom,
	loadSecretsAtom,
} from '../secrets/secrets.store.ts';
import { variablesAskAtom } from '../variables/variables.store.ts';
import {
	dropEnvironment,
	secretOf,
} from '../viewers/http/environments.model.ts';
import styles from './HttpSettings.module.css';

/**
 * The environments of the person: the places their requests are made against, each
 * with the values `{{name}}` takes there, and the one that is in use. A value marked
 * as a secret is kept in the store of the system and never shown again.
 *
 * @returns http settings
 */
export const HttpSettings = () => {
	const texts = useAppTexts().httpSettings;
	const confirm = useConfirm();
	const http = useAtomValue(draftOf('http'))?.http;
	const updateConfig = useSetAtom(updateDraftAtom);
	const ask = useSetAtom(variablesAskAtom);
	const loadSecrets = useSetAtom(loadSecretsAtom);
	const onSettled = useSetAtom(onSettledAtom);
	const forgetUnnamed = useSetAtom(forgetUnnamedAtom);
	const { items, paging } = usePages(http?.environments ?? []);

	useEffect(() => {
		void loadSecrets();
	}, [loadSecrets]);

	if (!http) return null;

	const { environments } = http;
	const change = (next: (held: HttpConfig) => HttpConfig) =>
		updateConfig((config) => ({ ...config, http: next(config.http) }));

	const remove = async ({ name, variables }: HttpEnvironment) => {
		const isSure = await confirm({
			confirmLabel: texts.remove,
			message: texts.removeMessage,
			title: texts.removeTitle(name),
			tone: 'danger',
		});

		if (!isSure) return;

		await change((held) => dropEnvironment(held, name));

		// the values it kept as secrets are forgotten with it
		await onSettled(() =>
			forgetUnnamed(
				Object.values(variables).flatMap(
					(value) => secretOf(value) ?? [],
				),
			),
		);
	};

	return (
		<>
			<Alert tone='info'>{texts.how}</Alert>
			<SettingsGroup title={texts.title}>
				{environments.length === 0 && (
					<p className={styles.empty}>{texts.empty}</p>
				)}
				{environments.length > 0 && (
					<SettingsRow hint={texts.activeHint} label={texts.active}>
						<Select
							aria-label={texts.active}
							onChange={(event) =>
								void change((held) => ({
									...held,
									activeEnvironment: event.target.value,
								}))
							}
							options={[
								{ label: texts.none, value: '' },
								...environments.map(({ name }) => ({
									label: name,
									value: name,
								})),
							]}
							value={
								environments.some(
									({ name }) =>
										name === http.activeEnvironment,
								)
									? http.activeEnvironment
									: ''
							}
						/>
					</SettingsRow>
				)}
				<SettingsRow
					hint={texts.everyHint(Object.keys(http.variables).length)}
					label={texts.every}
				>
					<Button
						aria-label={texts.editOf(texts.every)}
						icon='edit'
						onClick={() => ask({ environment: '' })}
						size='sm'
						variant='ghost'
					>
						{texts.edit}
					</Button>
				</SettingsRow>
				{items.map((environment) => (
					<SettingsRow
						hint={texts.count(
							Object.keys(environment.variables).length,
						)}
						key={environment.name}
						label={environment.name}
					>
						<span className={styles.actions}>
							<Button
								aria-label={texts.editOf(environment.name)}
								icon='edit'
								onClick={() =>
									ask({ environment: environment.name })
								}
								size='sm'
								variant='ghost'
							>
								{texts.edit}
							</Button>
							<Button
								aria-label={texts.removeOf(environment.name)}
								icon='trash'
								onClick={() => void remove(environment)}
								size='sm'
								variant='ghost'
							>
								{texts.remove}
							</Button>
						</span>
					</SettingsRow>
				))}
				<ListPager {...paging} />
			</SettingsGroup>
			<Button
				icon='plus'
				onClick={() => ask({ environment: null })}
				variant='outlined'
			>
				{texts.add}
			</Button>
			<SettingsGroup title={texts.usageTitle}>
				<p className={styles.usage}>{texts.usage}</p>
				<pre className={styles.example}>
					{
						'"$VEKTORA_CLI" http GET "https://{{host}}/users" --env qa\n"$VEKTORA_CLI" http GET "https://{{host}}/users/{{id}}" --var id=7\n"$VEKTORA_CLI" run --env qa -- psql -h db.example.com'
					}
				</pre>
			</SettingsGroup>
		</>
	);
};
