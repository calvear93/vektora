import {
	Button,
	ColorPicker,
	Field,
	FormDialog,
	type HexColor,
	Input,
	Popover,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { recentColorsAtom } from '../look/recent-colors.store.ts';
import {
	ANSI_NAMES,
	type AppTheme,
	BASE_NAMES,
	SYNTAX_FALLBACK,
	SYNTAX_MORE_NAMES,
	SYNTAX_NAMES,
	syntaxColor,
	type SyntaxMoreName,
	typeOf,
} from './theme.model.ts';
import { editedThemeAtom, saveThemeAtom } from './themes.store.ts';
import { ThemeSample } from './ThemeSample.tsx';
import styles from './themes.module.css';

interface ColorButtonProps {
	color: string;
	label: string;
	onChange: (color: string) => void;
	/**
	 * For a colour the theme may leave unsaid: what leaves it so, said as the part it
	 * takes its colour from; nothing while it is not said.
	 */
	unset?: { label: string; run: () => void };
	/** Whether the colour is of another part: the theme does not say this one. */
	isTaken?: boolean;
}

/** A colour of a theme: its name, and a panel to choose another. */
const ColorButton = ({
	color,
	isTaken = false,
	label,
	onChange,
	unset,
}: ColorButtonProps) => {
	const texts = useAppTexts();
	const recent = useAtomValue(recentColorsAtom);
	const keepRecent = useSetAtom(recentColorsAtom);

	return (
		<Popover
			className={styles.colorField}
			label={label}
			onOpenChange={(isOpen) => {
				if (!isOpen) keepRecent(color);
			}}
			renderTrigger={(props) => (
				<button
					{...props}
					aria-label={texts.look.choose(label, color)}
					className={styles.color}
					type='button'
				>
					<span
						aria-hidden
						className={styles.colorMark}
						data-taken={isTaken || undefined}
						style={{ background: color }}
					/>
					{label}
				</button>
			)}
		>
			<ColorPicker
				aria-label={label}
				onValueChange={onChange}
				recent={recent}
				value={color as HexColor}
			/>
			{unset && (
				<Button
					className={styles.unset}
					icon='undo'
					onClick={unset.run}
					size='sm'
					variant='outlined'
				>
					{unset.label}
				</Button>
			)}
		</Popover>
	);
};

const Editor = ({ start }: { start: AppTheme }) => {
	const texts = useAppTexts().themes;
	const [theme, setTheme] = useAtom(editedThemeAtom);
	const current = theme ?? start;
	const change =
		(part: 'ansi' | 'colors' | 'syntax', name: string) =>
		(color: string) => {
			const next = {
				...current,
				[part]: { ...current[part], [name]: color },
			};

			// the solid buttons are of the accent chosen, not of the one the theme had
			if (part === 'colors' && name === 'accent') delete next.colors.fill;

			setTheme({ ...next, type: typeOf(next.colors.background) });
		};
	/** Leaves a part of code unsaid: it takes the colour of another again. */
	const unset = (name: SyntaxMoreName) => () => {
		const { [name]: _left, ...syntax } = current.syntax;

		setTheme({ ...current, syntax });
	};
	const parts = [
		{ colors: current.colors, names: BASE_NAMES, part: 'colors' },
		{ colors: current.syntax, names: SYNTAX_NAMES, part: 'syntax' },
		{ colors: current.ansi, names: ANSI_NAMES, part: 'ansi' },
	] as const;
	const group = ({ colors, names, part }: (typeof parts)[number]) => (
		<fieldset className={styles.colors} key={part}>
			<legend>{texts.parts[part]}</legend>
			{names.map((name) => (
				<ColorButton
					color={(colors as Record<string, string>)[name]}
					key={name}
					label={(texts[part] as Record<string, string>)[name]}
					onChange={change(part, name)}
				/>
			))}
		</fieldset>
	);

	return (
		<div className={styles.editor}>
			<div className={styles.editorHead}>
				<Field label={texts.name} required>
					<Input
						maxLength={60}
						name='name'
						onChange={(event) =>
							setTheme({ ...current, name: event.target.value })
						}
						required
						spellCheck={false}
						value={current.name}
					/>
				</Field>
				<ThemeSample look={current} />
			</div>
			{parts.slice(0, 2).map((part) => group(part))}
			<fieldset className={styles.colors}>
				<legend>{texts.parts.more}</legend>
				<p className={styles.colorsHint}>{texts.moreHint}</p>
				{SYNTAX_MORE_NAMES.map((name) => (
					<ColorButton
						color={syntaxColor(current.syntax, name)}
						isTaken={current.syntax[name] === undefined}
						key={name}
						label={texts.more[name]}
						onChange={change('syntax', name)}
						unset={
							current.syntax[name] === undefined
								? undefined
								: {
										label: texts.sameAs(
											texts.syntax[SYNTAX_FALLBACK[name]],
										),
										run: unset(name),
									}
						}
					/>
				))}
			</fieldset>
			{parts.slice(2).map((part) => group(part))}
		</div>
	);
};

/**
 * Where a theme of the person is changed: every colour it says, seen on the app as it
 * is chosen. Left without saving, nothing of it stays.
 *
 * @returns theme dialog
 */
export const ThemeDialog = () => {
	const texts = useAppTexts().themes;
	const [theme, setTheme] = useAtom(editedThemeAtom);
	const save = useSetAtom(saveThemeAtom);
	const [start, setStart] = useState<AppTheme | null>(null);

	// the one it started from, while it is open: what is typed does not mount it again
	if (theme && !start) setStart(theme);
	if (!theme && start) setStart(null);

	return (
		<FormDialog
			onOpenChange={(isOpen) => {
				if (!isOpen) setTheme(null);
			}}
			onSubmit={async () => {
				if (!theme) return;

				await save({ ...theme, name: theme.name.trim() });
				setTheme(null);
			}}
			open={theme !== null}
			size='lg'
			title={texts.editTitle}
		>
			{start && <Editor start={start} />}
		</FormDialog>
	);
};
