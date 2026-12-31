import {
	Alert,
	Badge,
	Button,
	Field,
	FormDialog,
	Input,
	SettingsGroup,
	SettingsRow,
	toast,
	useConfirm,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { errorWords } from '../../../ipc/error-words.ts';
import {
	type ClaudeAccount,
	type ClaudePlugin,
} from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { configOf } from '../../../store/config.store.ts';
import { TAB_COLORS } from '../../workspace/tabs.model.ts';
import { colorProps } from '../../workspace/tabs/tab-color.model.ts';
import { AccountMark } from './AccountMark.tsx';
import {
	accountProblem,
	folderFor,
	freeColor,
	MAIN_ACCOUNT,
} from './accounts.model.ts';
import {
	accountsAtom,
	accountStatusesAtom,
	checkAccountAtom,
	enterAccountAtom,
	removeAccountAtom,
	saveAccountAtom,
} from './accounts.store.ts';
import styles from './Accounts.module.css';

const failed = (error: unknown) => toast(errorWords(error), { tone: 'danger' });

/** The name, the colour and the folder of an account. */
const AccountDialog = ({
	account,
	onClose,
}: {
	account: ClaudeAccount;
	onClose: () => void;
}) => {
	const { accounts: texts, tabs } = useAppTexts();
	const accounts = useAtomValue(accountsAtom);
	const save = useSetAtom(saveAccountAtom);
	const [label, setLabel] = useState(account.label);
	const [color, setColor] = useState(account.color);
	// until the person writes one, the folder follows the name
	const [folder, setFolder] = useState(account.configDir);
	const isNew = !accounts.some(({ id }) => id === account.id);
	const configDir = folder || (isNew ? folderFor(label) : '');

	return (
		<FormDialog
			description={texts.dialogHint}
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
			onSubmit={async () => {
				const next = {
					...account,
					color,
					configDir: configDir.trim(),
					label: label.trim(),
				};
				const wrong = accountProblem(
					next,
					accounts.filter(({ id }) => id !== account.id),
				);

				// it stays open, and says why
				if (wrong) throw new Error(texts.problems[wrong]);

				await save(next);
			}}
			open
			submitLabel={isNew ? texts.create : texts.save}
			title={isNew ? texts.add : texts.edit}
		>
			<Field
				label={texts.name}
				required
			>
				<Input
					onChange={(event) => setLabel(event.target.value)}
					required
					value={label}
				/>
			</Field>
			<Field label={tabs.color}>
				<div
					aria-label={tabs.color}
					className={styles.colors}
					role='radiogroup'
				>
					{TAB_COLORS.map((one) => (
						<button
							aria-checked={one === color}
							aria-label={tabs.colors[one]}
							title={tabs.colors[one]}
							key={one}
							onClick={() => setColor(one)}
							role='radio'
							type='button'
							{...colorProps(one)}
						/>
					))}
				</div>
			</Field>
			<Field
				hint={isNew ? texts.folderHint : texts.folderMoved}
				label={texts.folder}
				required
			>
				<Input
					onChange={(event) => setFolder(event.target.value)}
					required
					value={configDir}
				/>
			</Field>
		</FormDialog>
	);
};

/** An account: who is signed in to it, and what can be done with it. */
const AccountRow = ({
	account,
	onEdit,
}: {
	/** Nothing for the main one, which is always there. */
	account?: ClaudeAccount;
	onEdit?: () => void;
}) => {
	const texts = useAppTexts().accounts;
	const confirm = useConfirm();
	const id = account?.id ?? MAIN_ACCOUNT;
	const status = useAtomValue(accountStatusesAtom)[id];
	const check = useSetAtom(checkAccountAtom);
	const enter = useSetAtom(enterAccountAtom);
	const remove = useSetAtom(removeAccountAtom);
	const isLinked =
		useAtomValue(configOf('agents'))?.agents.integration.enabled ?? false;
	const [plugin, setPlugin] = useState<ClaudePlugin>();
	const [isBusy, setBusy] = useState(false);
	const label = account?.label ?? texts.main;
	const isIn = status && 'isIn' in status && status.isIn;

	useEffect(() => {
		void check(id);
	}, [check, id]);

	// the plugin of the main one has a section of its own
	useEffect(() => {
		if (!id || !isLinked || !isIn) return;

		let isHere = true;

		ipc()
			.claude.plugin(id)
			.then((found) => {
				if (isHere) setPlugin(found);
			})
			.catch(() => undefined);

		return () => {
			isHere = false;
		};
	}, [id, isIn, isLinked]);

	const connect = async () => {
		setBusy(true);
		try {
			setPlugin(await ipc().claude.pluginChange(true, id));
			toast(texts.connected(label), { tone: 'success' });
		} catch (error) {
			failed(error);
		} finally {
			setBusy(false);
		}
	};
	const takeOff = async () => {
		if (!account) return;

		const isSure = await confirm({
			confirmLabel: texts.remove,
			message: texts.removeMessage(account.configDir),
			title: texts.removeTitle(label),
		});

		if (isSure) await remove(account.id).catch(failed);
	};
	const who =
		status && 'isIn' in status
			? status.isIn
				? [status.email, status.plan].filter(Boolean).join(' · ')
				: texts.out
			: (status?.problem ?? texts.asking);

	return (
		<SettingsRow
			hint={[who, account?.configDir].filter(Boolean).join(' — ')}
			label={label}
		>
			<div className={styles.state} data-account-row={id || 'main'}>
				<AccountMark id={id} />
				{isIn && <Badge tone='success'>{texts.in}</Badge>}
				{plugin && !plugin.isInstalled && (
					<Button
						icon='plug'
						loading={isBusy}
						onClick={() => void connect()}
						size='sm'
						title={texts.connectHint}
						variant='outlined'
					>
						{texts.connect}
					</Button>
				)}
				{status && !isIn && (
					<Button
						icon='user'
						onClick={() =>
							enter({ id, title: texts.enterIn(label) })
						}
						size='sm'
					>
						{texts.enter}
					</Button>
				)}
				<Button
					icon='refresh'
					iconOnly
					onClick={() => void check(id)}
					size='sm'
					title={texts.check}
					variant='ghost'
				>
					{texts.check}
				</Button>
				{account && (
					<>
						<Button
							icon='edit'
							iconOnly
							onClick={onEdit}
							size='sm'
							title={texts.edit}
							variant='ghost'
						>
							{texts.edit}
						</Button>
						<Button
							icon='trash'
							iconOnly
							onClick={() => void takeOff()}
							size='sm'
							title={texts.remove}
							variant='ghost'
						>
							{texts.remove}
						</Button>
					</>
				)}
			</div>
		</SettingsRow>
	);
};

/**
 * The accounts of Claude of the person: each keeps its own sign in, history and settings,
 * and is chosen for a tab. Claude itself signs in, in a terminal: the app sees no secret.
 *
 * @returns accounts settings
 */
export const AccountsSettings = () => {
	const texts = useAppTexts().accounts;
	const accounts = useAtomValue(accountsAtom);
	const statuses = useAtomValue(accountStatusesAtom);
	const [editing, setEditing] = useState<ClaudeAccount | null>(null);
	const main = statuses[MAIN_ACCOUNT];
	const overrides = main && 'overrides' in main ? main.overrides : [];

	return (
		<>
			<Alert tone='info'>{texts.how}</Alert>
			{overrides.length > 0 && (
				<Alert tone='warning'>
					{texts.overridden(overrides.join(', '))}
				</Alert>
			)}
			<SettingsGroup title={texts.title}>
				<AccountRow />
				{accounts.map((account) => (
					<AccountRow
						account={account}
						key={account.id}
						onEdit={() => setEditing(account)}
					/>
				))}
				<SettingsRow hint={texts.addHint} label={texts.another}>
					<Button
						icon='plus'
						onClick={() =>
							setEditing({
								id: crypto.randomUUID(),
								color: freeColor(accounts),
								configDir: '',
								label: '',
							})
						}
						size='sm'
						variant='outlined'
					>
						{texts.add}
					</Button>
				</SettingsRow>
			</SettingsGroup>
			{editing && (
				<AccountDialog
					account={editing}
					key={editing.id}
					onClose={() => setEditing(null)}
				/>
			)}
		</>
	);
};
