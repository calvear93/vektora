import { errorWords } from '../../ipc/error-words.ts';
import {
	Board,
	Button,
	Input,
	toast,
	useDialogs,
	useThemeDraft,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { type ChangeEvent, useId, useRef, useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { ipc } from '../../ipc/ipc.ts';
import { isHeldAtom } from '../../store/config.store.ts';
import { BoardItem } from '../board/BoardList.tsx';
import { boardAtom } from '../board/boards.store.ts';
import { matchesText } from './theme-choice.ts';
import { useThemeChoice } from './theme-choice.hook.ts';
import { IMPORT_MAX, includedBy } from './theme-import.model.ts';
import { idFrom, type ThemeType } from './theme.model.ts';
import {
	chooseThemeAtom,
	editedThemeAtom,
	importThemeAtom,
	removeThemeAtom,
	themesAtom,
} from './themes.store.ts';
import { ThemeSample } from './ThemeSample.tsx';
import styles from './themes.module.css';

/** The themes of the light, or of the dark, and what can be done with the chosen one. */
const Gallery = ({ query, type }: { query: string; type: ThemeType }) => {
	const texts = useAppTexts().themes;
	const name = useId();
	const all = useAtomValue(themesAtom);
	const choose = useSetAtom(chooseThemeAtom);
	const edit = useSetAtom(editedThemeAtom);
	const remove = useSetAtom(removeThemeAtom);
	const dialogs = useDialogs();
	const { current, isPersonal, options } = useThemeChoice(type);
	const shown = options.filter(({ theme }) => matchesText(theme.name, query));
	const copy = () => {
		const label = texts.copyOf(current.theme.name);

		edit({
			...current.theme,
			id: idFrom(
				label,
				all.map(({ id }) => id),
			),
			name: label,
		});
	};
	const deleteIt = async () => {
		const isSure = await dialogs.confirm({
			confirmLabel: texts.remove,
			message: texts.removeMessage,
			icon: 'trash',
			title: texts.removeTitle(current.theme.name),
			tone: 'danger',
		});

		if (!isSure) return;

		try {
			await remove(current.theme);
		} catch (error) {
			toast(errorWords(error), { tone: 'danger' });
		}
	};
	const exportIt = async () => {
		try {
			if (await ipc().themeExport(current.theme))
				toast(texts.exported(current.theme.name), { tone: 'success' });
		} catch (error) {
			toast(errorWords(error), { tone: 'danger' });
		}
	};

	return (
		<section aria-label={texts.of[type]} className={styles.board}>
			{shown.length === 0 ? (
				<p className={styles.none}>{texts.none(query)}</p>
			) : (
				<div
					aria-label={texts.of[type]}
					className={styles.gallery}
					data-size='lg'
					role='radiogroup'
				>
					{shown.map(({ id, theme }) => (
						<label className={styles.option} key={id || 'own'}>
							<input
								checked={current.id === id}
								className={styles.input}
								name={name}
								onChange={() => void choose({ id, type })}
								type='radio'
								value={id}
							/>
							<ThemeSample look={theme} />
							<span className={styles.name} title={theme.name}>
								{theme.name}
							</span>
						</label>
					))}
				</div>
			)}
			<footer className={styles.actions}>
				<strong>{current.theme.name}</strong>
				{isPersonal && (
					<Button
						icon='edit'
						onClick={() => edit(current.theme)}
						size='sm'
						variant='outlined'
					>
						{texts.edit}
					</Button>
				)}
				<Button icon='copy' onClick={copy} size='sm' variant='outlined'>
					{texts.duplicate}
				</Button>
				<Button
					onClick={() => void exportIt()}
					size='sm'
					variant='outlined'
				>
					{texts.export}
				</Button>
				{isPersonal && (
					<Button
						icon='trash'
						onClick={() => void deleteIt()}
						size='sm'
						variant='outlined'
					>
						{texts.remove}
					</Button>
				)}
			</footer>
		</section>
	);
};

/**
 * The colour themes, in a window of their own: one for when the app is light and another
 * for when it is dark. More can be taken from a file, or made from any of them.
 *
 * @returns the themes
 */
export const ThemesBoard = () => {
	const texts = useAppTexts().themes;
	const { highContrast, resolvedTheme, setTheme } = useThemeDraft();
	const [type, setType] = useState<ThemeType>(resolvedTheme);
	const [query, setQuery] = useState('');
	// opened from the settings, what is chosen waits there
	const isHeld = useAtomValue(isHeldAtom);
	const setBoard = useSetAtom(boardAtom);
	const take = useSetAtom(importThemeAtom);
	const input = useRef<HTMLInputElement>(null);
	const chosen = {
		dark: useThemeChoice('dark').current.theme,
		light: useThemeChoice('light').current.theme,
	};
	const takeFile = async (event: ChangeEvent<HTMLInputElement>) => {
		const { files } = event.target;
		const file = files?.[0];

		if (!file) return;

		try {
			const source = file.size > IMPORT_MAX ? '' : await file.text();
			const theme = await take({ name: file.name, source });
			const base = includedBy(source);

			// it is seen where it went
			if (theme) {
				setType(theme.type);
				setQuery('');
			}
			if (theme && base)
				toast(texts.importedInPart(theme.name, base), {
					tone: 'warning',
				});
			else if (theme)
				toast(texts.imported(theme.name, texts.types[theme.type]), {
					tone: 'success',
				});
			else toast(texts.notATheme(file.name), { tone: 'danger' });
		} catch (error) {
			toast(errorWords(error), { tone: 'danger' });
		} finally {
			// the same file can be chosen again
			if (input.current) input.current.value = '';
		}
	};

	return (
		<Board
			icon='palette'
			onOpenChange={(isOpen) => {
				if (!isOpen) setBoard(null);
			}}
			open
			side={
				<>
					{(['light', 'dark'] as const).map((one) => (
						<BoardItem
							className={styles.mode}
							detail={chosen[one].name}
							isChosen={type === one}
							key={one}
							leading={<ThemeSample look={chosen[one]} />}
							onClick={() => setType(one)}
							title={texts.of[one]}
						/>
					))}
					{isHeld && <p className={styles.none}>{texts.waits}</p>}
					{!isHeld && type !== resolvedTheme && (
						<Button
							icon={type === 'dark' ? 'moon' : 'sun'}
							onClick={() => setTheme(type)}
							size='sm'
							variant='outlined'
						>
							{texts.wear[type]}
						</Button>
					)}
					{highContrast && (
						<p className={styles.none}>{texts.contrastHint}</p>
					)}
				</>
			}
			sideLabel={texts.modes}
			title={texts.title}
			tools={
				<>
					<Input
						aria-label={texts.search}
						onChange={(event) => setQuery(event.target.value)}
						placeholder={texts.search}
						size='sm'
						type='search'
						value={query}
					/>
					<input
						accept='.json,.jsonc'
						aria-label={texts.import}
						hidden
						onChange={(event) => void takeFile(event)}
						ref={input}
						type='file'
					/>
					<Button
						icon='plus'
						onClick={() => input.current?.click()}
						size='sm'
						title={texts.importHint}
						variant='outlined'
					>
						{texts.import}
					</Button>
				</>
			}
		>
			<Gallery key={type} query={query} type={type} />
		</Board>
	);
};
