import {
	Button,
	Field,
	FormDialog,
	Input,
	Textarea,
	useConfirm,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type ShellProfile } from '../../ipc/ipc.model.ts';
import { saveDraftAtom, updateDraftAtom } from '../../store/config.store.ts';
import { ProfileIcon } from '../profile-icon/ProfileIcon.tsx';
import { draftDefaultShellAtom } from '../workspace/workspace.store.ts';
import { ColorField, IconField, readColor } from './LookFields.tsx';
import {
	formatEnv,
	parseArgs,
	parseEnv,
	profileId,
	saveProfile,
} from './profiles.model.ts';
import styles from './ProfilesSettings.module.css';

export interface ProfileDialogProps {
	/** The profile in the form; one with no id is a new one. None, no form. */
	profile: ShellProfile | null;
	/** The title of the form, when it is not the one of a new or a changed profile. */
	title?: string;
	/** Tells that the form was left, saved or not. */
	onClose: () => void;
	/** Tells the profile that was saved. */
	onSaved?: (profile: ShellProfile) => void;
}

/**
 * The form of a shell profile: its name, what it runs, where, and the look of its
 * tabs. It keeps the profile in the settings when it is saved.
 *
 * @param props - the profile and what to tell
 *
 * @returns profile dialog
 */
export const ProfileDialog = ({
	onClose,
	onSaved,
	profile,
	title,
}: ProfileDialogProps) => {
	const { profiles: texts } = useAppTexts();
	const confirm = useConfirm();
	const defaultShell = useAtomValue(draftDefaultShellAtom);
	const updateConfig = useSetAtom(updateDraftAtom);
	const saveConfig = useSetAtom(saveDraftAtom);

	const submit = async (data: FormData) => {
		if (!profile) return;

		const text = (name: string) => String(data.get(name) ?? '').trim();
		const label = text('label');
		let saved: ShellProfile | undefined;

		await saveConfig((config) => {
			saved = {
				...profile,
				id:
					profile.id ||
					profileId(
						label,
						config.shells.map(({ id }) => id),
					),
				args: parseArgs(text('args')),
				color: readColor(data),
				command: text('command'),
				cwd: text('cwd'),
				env: parseEnv(text('env')),
				icon: text('icon'),
				label,
			};

			return { ...config, shells: saveProfile(config.shells, saved) };
		});
		onClose();
		if (saved) onSaved?.(saved);
	};

	const remove = async (removed: ShellProfile) => {
		const isSure = await confirm({
			confirmLabel: texts.remove,
			title: texts.removeTitle(removed.label),
			tone: 'danger',
		});

		if (!isSure) return;

		onClose();
		await updateConfig((config) => ({
			...config,
			shells: config.shells.filter(({ id }) => id !== removed.id),
		}));
	};

	return (
		<FormDialog
			key={profile?.id ?? 'none'}
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={submit}
			open={profile !== null}
			title={title ?? (profile?.id ? texts.editTitle : texts.addTitle)}
		>
			{profile && (
				<div className={styles.form}>
					<Field label={texts.name} required>
						<Input
							defaultValue={profile.label}
							name='label'
							required
						/>
					</Field>
					<Field
						hint={texts.commandHint}
						label={texts.command}
						required
					>
						<Input
							defaultValue={profile.command}
							name='command'
							required
							spellCheck={false}
						/>
					</Field>
					<Field hint={texts.argsHint} label={texts.args} optional>
						<Textarea
							defaultValue={profile.args.join('\n')}
							name='args'
							rows={3}
							spellCheck={false}
						/>
					</Field>
					<Field hint={texts.cwdHint} label={texts.cwd} optional>
						<Input
							defaultValue={profile.cwd}
							name='cwd'
							spellCheck={false}
						/>
					</Field>
					<Field hint={texts.envHint} label={texts.env} optional>
						<Textarea
							defaultValue={formatEnv(profile.env)}
							name='env'
							rows={3}
							spellCheck={false}
						/>
					</Field>
					<div className={styles.look}>
						<IconField
							automatic={
								<ProfileIcon
									profile={{ ...profile, icon: '' }}
									size={20}
								/>
							}
							label={texts.icon}
							value={profile.icon}
						/>
						<ColorField
							hint={texts.lookHint}
							label={texts.color}
							value={profile.color}
						/>
					</div>
					{profile.id && (
						<div className={styles.formActions}>
							<Button
								disabled={profile.id === defaultShell?.id}
								onClick={() => {
									void updateConfig((config) => ({
										...config,
										terminal: {
											...config.terminal,
											defaultShell: profile.id,
										},
									}));
								}}
								size='sm'
								variant='outlined'
							>
								{texts.makeDefault}
							</Button>
							<Button
								icon='trash'
								onClick={() => void remove(profile)}
								size='sm'
								variant='destructive'
							>
								{texts.remove}
							</Button>
						</div>
					)}
				</div>
			)}
		</FormDialog>
	);
};
