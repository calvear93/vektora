import { Field, FormDialog, Input, SegmentedControl } from '#libs/ui-core';
import { atom, useAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { AvatarPicker } from './AvatarPicker.tsx';
import { IconPicker } from './IconPicker.tsx';
import { iconOfLetters, lettersOf } from './letters.model.ts';
import { LookMark } from './LookMark.tsx';
import styles from './look.module.css';

type PickMode = 'avatar' | 'icon';

/** What tells a tab or a group: its icon, and the avatar of the agent in it. */
export interface PickedLook {
	avatar?: string;
	icon?: string;
}

/** An icon or an avatar being chosen: what it starts from, and who takes the one chosen. */
export interface IconPick extends PickedLook {
	apply: (look: PickedLook) => void;
	/** What it opens on; without it there are only icons to choose from. */
	mode?: PickMode;
}

/** The icon being chosen for a tab or a group, while its dialog is open. */
export const iconPickAtom = atom<IconPick | null>(null);

interface IconPickFormProps {
	pick: IconPick;
	onClose: () => void;
}

const IconPickForm = ({ onClose, pick }: IconPickFormProps) => {
	const texts = useAppTexts().tabs;
	const [mode, setMode] = useState<PickMode>(pick.mode ?? 'icon');
	const [icon, setIcon] = useState(pick.icon ?? '');
	const [text, setText] = useState(lettersOf(pick.icon) ?? '');
	const [avatar, setAvatar] = useState(pick.avatar ?? '');
	const isAvatar = mode === 'avatar';

	return (
		<FormDialog
			onOpenChange={(isOpen) => {
				if (!isOpen) onClose();
			}}
			onSubmit={() => {
				// an icon takes the avatar away; an avatar leaves the icon under it
				pick.apply(
					isAvatar
						? { avatar: avatar || 'auto', icon: pick.icon }
						: { avatar: undefined, icon: icon || undefined },
				);
				onClose();

				return Promise.resolve();
			}}
			open
			submitLabel={isAvatar ? texts.useAvatar : texts.useIcon}
			title={isAvatar ? texts.avatarTitle : texts.iconTitle}
		>
			{pick.mode && (
				<SegmentedControl
					legend={texts.icon}
					onValueChange={(value) => setMode(value as PickMode)}
					options={[
						{ label: texts.icon, value: 'icon' },
						{ label: texts.avatar, value: 'avatar' },
					]}
					size='sm'
					value={mode}
				/>
			)}
			{isAvatar ? (
				<>
					<p className={styles.note}>{texts.avatarHint}</p>
					<AvatarPicker
						columns={8}
						onChoose={setAvatar}
						value={avatar}
					/>
				</>
			) : (
				<>
					<div className={styles.lettersField}>
						<Field hint={texts.lettersHint} label={texts.letters}>
							<Input
								maxLength={8}
								onChange={(event) => {
									setText(event.target.value);
									setIcon(
										iconOfLetters(event.target.value) ?? '',
									);
								}}
								value={text}
							/>
						</Field>
						<span aria-hidden className={styles.lettersTile}>
							{icon ? <LookMark icon={icon} /> : '–'}
						</span>
					</div>
					<IconPicker
						automatic={texts.defaultIcon}
						onChoose={(name) => {
							setText('');
							setIcon(name);
						}}
						value={icon}
					/>
				</>
			)}
		</FormDialog>
	);
};

/**
 * Where any icon or avatar of the catalogue is chosen for a tab, and any icon for a group.
 *
 * @returns icon pick dialog
 */
export const IconPickDialog = () => {
	const [pick, setPick] = useAtom(iconPickAtom);

	return pick && <IconPickForm onClose={() => setPick(null)} pick={pick} />;
};
