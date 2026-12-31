import { errorWords } from '../../ipc/error-words.ts';
import {
	Alert,
	Badge,
	Button,
	SettingsGroup,
	SettingsRow,
	toast,
	useConfirm,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type SecretInfo } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configOf } from '../../store/config.store.ts';
import { ListPager } from '../lists/ListPager.tsx';
import { usePages } from '../lists/pages.hook.ts';
import { NEW_SECRET, secretAskAtom } from '../variables/variables.store.ts';
import { environmentSecrets } from '../viewers/http/environments.model.ts';
import {
	loadSecretsAtom,
	secretsAtom,
	secretsProblemAtom,
} from './secrets.store.ts';
import styles from './SecretsSettings.module.css';

const reason = errorWords;

/**
 * The secrets of the person that belong to no environment: their names and the hosts
 * each may be sent to. A value is written here and never shown again: the broker puts
 * it in the requests that name it, and takes it out of their answers. The values an
 * environment keeps as secrets are edited with their environment.
 *
 * @returns secrets settings
 */
export const SecretsSettings = () => {
	const texts = useAppTexts().secrets;
	const confirm = useConfirm();
	const all = useAtomValue(secretsAtom);
	const problem = useAtomValue(secretsProblemAtom);
	const load = useSetAtom(loadSecretsAtom);
	const ofEnvironments = environmentSecrets(
		useAtomValue(configOf('http'))?.http,
	);
	const ask = useSetAtom(secretAskAtom);
	const secrets =
		all?.filter(({ name }) => !ofEnvironments.includes(name)) ?? null;
	const { items, paging } = usePages(secrets ?? []);

	useEffect(() => {
		void load();
	}, [load]);

	const remove = async (secret: SecretInfo) => {
		const isSure = await confirm({
			confirmLabel: texts.remove,
			message: texts.removeMessage,
			title: texts.removeTitle(secret.name),
			tone: 'danger',
		});

		if (!isSure) return;

		try {
			await ipc().secrets.delete(secret.name);
			await load();
		} catch (error) {
			toast(reason(error), { tone: 'danger' });
		}
	};

	return (
		<>
			<Alert tone='info'>{texts.how}</Alert>
			{problem && <Alert tone='danger'>{problem}</Alert>}
			<SettingsGroup title={texts.title}>
				{secrets?.length === 0 && (
					<p className={styles.empty}>{texts.empty}</p>
				)}
				{items.map((secret) => (
					<SettingsRow
						hint={
							<span className={styles.hosts}>
								{secret.allowedHosts.join(', ')}
								{secret.note && ` — ${secret.note}`}
							</span>
						}
						key={secret.name}
						label={secret.name}
					>
						<span className={styles.actions}>
							{!secret.hasValue && (
								<Badge tone='warning'>{texts.noValue}</Badge>
							)}
							{secret.allowRun && (
								<Badge tone='info'>{texts.forCommands}</Badge>
							)}
							<Button
								aria-label={texts.editOf(secret.name)}
								icon='edit'
								onClick={() => ask({ isNew: false, secret })}
								size='sm'
								variant='ghost'
							>
								{texts.edit}
							</Button>
							<Button
								aria-label={texts.removeOf(secret.name)}
								icon='trash'
								onClick={() => void remove(secret)}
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
				onClick={() => ask({ isNew: true, secret: NEW_SECRET })}
				variant='outlined'
			>
				{texts.add}
			</Button>
			<SettingsGroup title={texts.usageTitle}>
				<p className={styles.usage}>{texts.usage}</p>
				<pre className={styles.example}>
					{
						'"$VEKTORA_CLI" http GET https://api.example.com/users \\\n  -H "Authorization: Bearer {{secret:API_TOKEN}}"\n"$VEKTORA_CLI" run --secret DB_PASSWORD=PGPASSWORD -- psql -h db.example.com'
					}
				</pre>
			</SettingsGroup>
		</>
	);
};
