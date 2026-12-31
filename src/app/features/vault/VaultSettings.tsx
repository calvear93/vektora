import {
	Alert,
	Button,
	Checkbox,
	Input,
	PasswordInput,
	SettingsGroup,
	SettingsRow,
	toast,
	useDialogs,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { appErrorOf } from '../../ipc/app-error.ts';
import { errorWords } from '../../ipc/error-words.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configSaved } from '../../store/config.store.ts';
import { nativePath } from '../files/files.model.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { loadSecretsAtom } from '../secrets/secrets.store.ts';
import { repositoryOf, SHORTEST_WORDS, wordsProblem } from './vault.model.ts';
import { loadVaultAtom, vaultAtom, vaultStatusAtom } from './vault.store.ts';
import { useRestart } from '../system/restart.hook.ts';
import styles from './VaultSettings.module.css';

/**
 * The folder of the person their settings live in, like a vault of notes: where it is,
 * its changes in git (kept, brought and sent from here), and the secrets, that go in it
 * only sealed with words of the person.
 *
 * @returns vault settings
 */
export const VaultSettings = () => {
	const texts = useAppTexts().vault;
	const dialogs = useDialogs();
	const loadSecrets = useSetAtom(loadSecretsAtom);
	const state = useAtomValue(vaultAtom);
	const status = useAtomValue(vaultStatusAtom);
	const read = useSetAtom(loadVaultAtom);
	const [busy, setBusy] = useState<string | null>(null);
	const [message, setMessage] = useState('');
	const [words, setWords] = useState('');
	const [again, setAgain] = useState('');
	const [opening, setOpening] = useState('');
	const [hasSessions, setSessions] = useState(false);
	const folder = state?.next ?? '';

	useEffect(() => {
		void read();
	}, [read]);

	/** Does one thing at a time, says how it went, and reads everything again. */
	const attempt = async (
		name: string,
		run: () => Promise<string | undefined>,
	) => {
		if (busy) return;

		setBusy(name);

		try {
			const done = await run();

			if (done) toast(done, { tone: 'success' });
		} catch (error) {
			// what the person said no to is not a trouble
			if (appErrorOf(error).code !== 'cancelled')
				toast(errorWords(error), { tone: 'danger' });
		}

		await read();
		setBusy(null);
	};

	const choose = async () => {
		// asked with the dialog of the system: a folder that is there, by its whole path
		const given = await ipc()
			.folderPick()
			.catch((error: unknown) => {
				toast(errorWords(error), { tone: 'danger' });

				return null;
			});

		if (!given) return;

		await attempt('choose', async () => {
			const { copied, hadSettings } = await ipc().vault.choose(given);

			return hadSettings ? texts.adopted : texts.copied(copied.length);
		});
	};

	const leave = async () => {
		const isSure = await dialogs.confirm({
			confirmLabel: texts.leave,
			message: texts.leaveMessage,
			title: texts.leaveTitle,
		});

		if (isSure)
			await attempt('leave', async () => {
				await ipc().vault.leave();

				return undefined;
			});
	};

	const restart = useRestart();

	const setRemote = async () => {
		const url = await dialogs.prompt({
			confirmLabel: texts.git.remoteSet,
			hint: texts.git.remoteHint,
			label: texts.git.remote,
			placeholder: 'https://example.com/me/vektora-vault.git',
			required: true,
			title: texts.git.remoteTitle,
		});

		if (url)
			await attempt('remote', async () => {
				await ipc().vault.gitRemote(url);

				return texts.git.remoteDone;
			});
	};

	if (!state) return null;

	const repository = repositoryOf(folder, status?.root);
	const changes = status?.files.length ?? 0;
	const problem = wordsProblem(words, again);
	const isRestartDue = state.next !== state.folder;

	return (
		<>
			<SettingsGroup title={texts.title}>
				<p className={styles.lead}>{texts.lead}</p>
				<SettingsRow
					group
					hint={folder ? texts.folderHint : texts.baseHint}
					label={texts.folder}
				>
					<div className={styles.folder}>
						<code data-vault-folder=''>
							{nativePath(folder || state.base)}
						</code>
						<span className={styles.actions}>
							<Button
								disabled={busy !== null}
								icon='folder-open'
								onClick={() => void choose()}
								size='sm'
								variant='outlined'
							>
								{folder ? texts.change : texts.choose}
							</Button>
							{folder && (
								<Button
									disabled={busy !== null}
									onClick={() => void leave()}
									size='sm'
									variant='ghost'
								>
									{texts.leave}
								</Button>
							)}
						</span>
					</div>
				</SettingsRow>
				{state.isMissing && (
					<Alert tone='warning'>{texts.missing}</Alert>
				)}
				{isRestartDue && !state.isMissing && (
					<Alert
						actions={
							<Button
								disabled={busy !== null}
								icon='refresh'
								onClick={() => void restart()}
								size='sm'
								variant='outlined'
							>
								{texts.restartNow}
							</Button>
						}
						tone='info'
					>
						{texts.restart}
					</Alert>
				)}
			</SettingsGroup>
			{folder && !state.isMissing && (
				<SettingsGroup title={texts.git.title}>
					{repository === 'none' && (
						<SettingsRow
							group
							hint={texts.git.noneHint}
							label={texts.git.repository}
						>
							<Button
								disabled={busy !== null}
								icon='git-branch'
								onClick={() =>
									void attempt('init', async () => {
										await ipc().vault.gitInit();

										return texts.git.made;
									})
								}
								size='sm'
								variant='outlined'
							>
								{texts.git.make}
							</Button>
						</SettingsRow>
					)}
					{repository === 'elsewhere' && (
						<Alert tone='warning'>
							{texts.git.elsewhere(
								nativePath(status?.root ?? ''),
							)}
						</Alert>
					)}
					{repository === 'own' && status && (
						<>
							{status.ahead > 0 && status.behind > 0 && (
								<Alert tone='warning'>
									{texts.git.diverged(
										status.ahead,
										status.behind,
									)}
								</Alert>
							)}
							<SettingsRow
								group
								hint={
									status.upstream
										? texts.git.sync(
												status.ahead,
												status.behind,
											)
										: texts.git.noRemote
								}
								label={texts.git.repository}
							>
								<span className={styles.actions}>
									<code>{status.branch ?? '—'}</code>
									<Button
										disabled={busy !== null}
										icon={MENU_ICONS.fetch}
										onClick={() =>
											void attempt('fetch', async () => {
												await ipc().git.act(folder, {
													kind: 'fetch',
												});

												return texts.git.fetched;
											})
										}
										size='sm'
										variant='outlined'
									>
										{texts.git.fetch}
									</Button>
									<Button
										disabled={busy !== null}
										icon={MENU_ICONS.pull}
										onClick={() =>
											void attempt('pull', async () => {
												// only forward: what went two ways is
												// joined in the panel of Git, not here
												await ipc().git.act(folder, {
													how: 'ff',
													kind: 'pull',
												});

												return texts.git.pulled;
											})
										}
										size='sm'
										variant='outlined'
									>
										{texts.git.pull}
									</Button>
									<Button
										disabled={busy !== null}
										icon={MENU_ICONS.push}
										onClick={() =>
											void attempt('push', async () => {
												await ipc().git.push(folder);

												return texts.git.pushed;
											})
										}
										size='sm'
										variant='outlined'
									>
										{texts.git.push}
									</Button>
									<Button
										disabled={busy !== null}
										onClick={() => void setRemote()}
										size='sm'
										variant='ghost'
									>
										{texts.git.remote}
									</Button>
								</span>
							</SettingsRow>
							<SettingsRow
								group
								hint={texts.git.changesHint}
								label={texts.git.changes(changes)}
							>
								<span className={styles.commit}>
									<Input
										aria-label={texts.git.message}
										disabled={changes === 0}
										onChange={(event) =>
											setMessage(event.target.value)
										}
										placeholder={texts.git.messageDefault}
										value={message}
									/>
									<Button
										disabled={
											busy !== null || changes === 0
										}
										icon='check'
										onClick={() =>
											void attempt('commit', async () => {
												await ipc().git.stage(
													folder,
													[],
												);
												await ipc().git.commit(
													folder,
													message.trim() ||
														texts.git
															.messageDefault,
												);
												setMessage('');

												return texts.git.committed;
											})
										}
										size='sm'
									>
										{texts.git.commit}
									</Button>
								</span>
							</SettingsRow>
						</>
					)}
				</SettingsGroup>
			)}
			{folder && !state.isMissing && (
				<SettingsGroup title={texts.secrets.title}>
					<p className={styles.lead}>{texts.secrets.lead}</p>
					<SettingsRow
						group
						hint={texts.secrets.sealHint(SHORTEST_WORDS)}
						label={texts.secrets.seal}
					>
						<div className={styles.seal}>
							<span className={styles.words}>
								<PasswordInput
									aria-label={texts.secrets.words}
									autoComplete='new-password'
									onChange={(event) =>
										setWords(event.target.value)
									}
									placeholder={texts.secrets.words}
									value={words}
								/>
								<PasswordInput
									aria-label={texts.secrets.again}
									autoComplete='new-password'
									onChange={(event) =>
										setAgain(event.target.value)
									}
									placeholder={texts.secrets.again}
									value={again}
								/>
								<Button
									disabled={
										busy !== null || problem !== undefined
									}
									icon='key-round'
									onClick={() =>
										void attempt('seal', async () => {
											const count =
												await ipc().vault.seal(
													words,
													hasSessions,
												);

											setWords('');
											setAgain('');

											return texts.secrets.sealed(count);
										})
									}
									size='sm'
								>
									{texts.secrets.sealNow}
								</Button>
							</span>
							<Checkbox
								checked={hasSessions}
								onChange={(event) =>
									setSessions(event.target.checked)
								}
								size='sm'
							>
								{texts.secrets.withSessions}
							</Checkbox>
							{words !== '' && problem === 'different' && (
								<small className={styles.note}>
									{texts.secrets.different}
								</small>
							)}
						</div>
					</SettingsRow>
					{state.hasSealed && (
						<SettingsRow
							group
							hint={texts.secrets.openHint}
							label={texts.secrets.open}
						>
							<span className={styles.words}>
								<PasswordInput
									aria-label={texts.secrets.wordsOf}
									autoComplete='off'
									onChange={(event) =>
										setOpening(event.target.value)
									}
									placeholder={texts.secrets.wordsOf}
									value={opening}
								/>
								<Button
									disabled={busy !== null || opening === ''}
									icon='lock-open'
									onClick={() =>
										void attempt('open', async () => {
											const count =
												await ipc().vault.unseal(
													opening,
												);

											setOpening('');
											void loadSecrets();

											return texts.secrets.opened(count);
										})
									}
									size='sm'
									variant='outlined'
								>
									{texts.secrets.openNow}
								</Button>
							</span>
						</SettingsRow>
					)}
				</SettingsGroup>
			)}
		</>
	);
};
