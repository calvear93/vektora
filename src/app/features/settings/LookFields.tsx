import {
	AnyIcon,
	ColorPicker,
	type HexColor,
	SegmentedControl,
	useLocale,
} from '#libs/ui-core';
import { useAtom } from 'jotai';
import { type ReactNode, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Harness } from '../../ipc/ipc.model.ts';
import { harnessIcon } from '../agents/agents.model.ts';
import { AgentAvatar } from '../agents/avatar/AgentAvatar.tsx';
import { type Figure, isFigure } from '../agents/avatar/avatar.model.ts';
import { AvatarPicker } from '../look/AvatarPicker.tsx';
import { LookMark } from '../look/LookMark.tsx';
import { iconLabel } from '../look/icon-catalog.ts';
import { useIconWords } from '../look/icon-words.hook.ts';
import { IconPicker } from '../look/IconPicker.tsx';
import { PickerField } from '../look/PickerField.tsx';
import { recentColorsAtom } from '../look/recent-colors.store.ts';
import { TAB_COLORS, type TabColor } from '../workspace/tabs.model.ts';
import {
	colorProps,
	PALETTE,
	readHex,
} from '../workspace/tabs/tab-color.model.ts';
import styles from '../look/look.module.css';

export interface IconFieldProps {
	/** What is shown when no icon is chosen. */
	automatic: ReactNode;
	label: string;
	/** The icon it starts from; empty for the automatic one. */
	value: string;
}

/**
 * The icon of something in a form (`icon`): any of the catalogue, or the one it gets by
 * itself.
 *
 * @param props - icon field props
 *
 * @returns icon field
 */
export const IconField = ({ automatic, label, value }: IconFieldProps) => {
	const { tabs: texts } = useAppTexts();
	const isSpanish = useLocale().locale.startsWith('es');
	const words = useIconWords();
	const [icon, setIcon] = useState(value);

	return (
		<PickerField
			current={
				icon ? iconLabel(icon, isSpanish, words) : texts.automaticIcon
			}
			label={label}
			mark={icon ? <AnyIcon name={icon} usual='terminal' /> : automatic}
			name='icon'
			value={icon}
		>
			<IconPicker
				automatic={texts.automaticIcon}
				onChoose={setIcon}
				value={icon}
			/>
		</PickerField>
	);
};

type MarkMode = 'avatar' | 'icon';

/** An icon, an avatar, and which of the two is shown. */
export type MarkValue = Pick<Harness, 'avatar' | 'icon' | 'mark'>;

export interface MarkFieldProps {
	/** The avatar when none is chosen. */
	automatic: Figure;
	label: string;
	/** What it starts from. */
	value: MarkValue;
	hint?: ReactNode;
	/** What shows with no icon chosen, where that is not the avatar. */
	plain?: { label: string; mark: ReactNode };
	onChange?: (value: MarkValue) => void;
}

/**
 * What tells a harness in a form: an icon or the avatar of its agents (`icon`, `avatar`),
 * and which of the two it is (`mark`). Going from one to the other leaves both as they
 * were chosen.
 *
 * @param props - mark field props
 *
 * @returns mark field
 */
export const MarkField = ({
	automatic,
	hint,
	label,
	onChange,
	plain,
	value,
}: MarkFieldProps) => {
	const { avatars, tabs: texts } = useAppTexts();
	const isSpanish = useLocale().locale.startsWith('es');
	const words = useIconWords();
	const [icon, setIcon] = useState(value.icon);
	const [avatar, setAvatar] = useState(value.avatar);
	const [mark, setMark] = useState(value.mark);
	const [mode, setMode] = useState<MarkMode>(
		harnessIcon(value) || (plain && value.mark !== 'avatar')
			? 'icon'
			: 'avatar',
	);
	const tell = (change: Partial<MarkValue>) =>
		onChange?.({ avatar, icon, mark, ...change });
	const isAvatar = mode === 'avatar';
	const figure = isFigure(avatar) ? avatar : undefined;
	const drawn = (
		<AgentAvatar figure={figure ?? automatic} mood='idle' size={32} />
	);

	return (
		<div>
			<input name='icon' type='hidden' value={icon} />
			<input name='avatar' type='hidden' value={avatar} />
			<PickerField
				current={
					!isAvatar && icon
						? iconLabel(icon, isSpanish, words)
						: figure
							? avatars.names[figure]
							: isAvatar || !plain
								? avatars.auto
								: plain.label
				}
				hint={hint}
				label={label}
				mark={
					!isAvatar && icon ? (
						<LookMark icon={icon} />
					) : isAvatar || !plain ? (
						drawn
					) : (
						plain.mark
					)
				}
				name='mark'
				value={mark}
			>
				<SegmentedControl
					legend={label}
					onValueChange={(next) => {
						setMode(next as MarkMode);
						setMark(next);
						tell({ mark: next });
					}}
					options={[
						{ label: texts.icon, value: 'icon' },
						{ label: texts.avatar, value: 'avatar' },
					]}
					size='sm'
					value={mode}
				/>
				{isAvatar ? (
					<AvatarPicker
						onChoose={(next) => {
							setAvatar(next);
							tell({ avatar: next });
						}}
						value={avatar}
					/>
				) : (
					<IconPicker
						automatic={texts.automaticIcon}
						onChoose={(next) => {
							setIcon(next);
							tell({ icon: next });
						}}
						value={icon}
					/>
				)}
			</PickerField>
		</div>
	);
};

export interface ColorFieldProps {
	label: string;
	/** The colour it starts from; empty for none. */
	value: string;
	hint?: ReactNode;
	onChange?: (color: string) => void;
}

/**
 * The colour of something in a form (`color`): one of the accents, any other, or none.
 *
 * @param props - color field props
 *
 * @returns color field
 */
export const ColorField = ({
	hint,
	label,
	onChange,
	value,
}: ColorFieldProps) => {
	const { tabs: texts } = useAppTexts();
	const [color, setColor] = useState(value);
	const choose = (next: string) => {
		setColor(next);
		onChange?.(next);
	};
	const [recent, keepRecent] = useAtom(recentColorsAtom);
	const accent = TAB_COLORS.find((other) => other === color);
	const hex = readHex(color);

	return (
		<PickerField
			current={accent ? texts.colors[accent] : (hex ?? texts.noColor)}
			hint={hint}
			label={label}
			mark={
				<span
					className={styles.swatch}
					{...colorProps(
						(color || undefined) as TabColor | undefined,
					)}
				/>
			}
			name='color'
			onOpenChange={(isOpen) => {
				if (!isOpen && hex) keepRecent(hex);
			}}
			value={color}
		>
			<div
				aria-label={texts.color}
				className={styles.accents}
				role='group'
			>
				{(['', ...TAB_COLORS] as const).map((name) => (
					<button
						aria-label={name ? texts.colors[name] : texts.noColor}
						aria-pressed={color === name}
						className={styles.tone}
						data-none={name === '' || undefined}
						key={name}
						onClick={() => choose(name)}
						title={name ? texts.colors[name] : texts.noColor}
						type='button'
						{...colorProps(name || undefined)}
					/>
				))}
			</div>
			<ColorPicker
				aria-label={texts.anyColor}
				onValueChange={choose}
				recent={recent}
				swatches={PALETTE}
				value={(hex ?? PALETTE[10]) as HexColor}
			/>
		</PickerField>
	);
};

/**
 * The colour chosen in a form with a `ColorField`.
 *
 * @param data - what the form holds
 *
 * @returns the colour; empty for none
 */
export const readColor = (data: FormData) => String(data.get('color') ?? '');
