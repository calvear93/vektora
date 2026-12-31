import {
	Button,
	Checkbox,
	Dialog,
	Select,
	Spinner,
	toast,
	useTheme,
} from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { Fragment, useEffect, useState } from 'react';
import { type AppTexts } from '../../i18n/en.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { errorWords } from '../../ipc/error-words.ts';
import { type Config, type EditorProfile } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';
import { configAtom } from '../../store/config.store.ts';
import { primaryFont } from '../settings/fonts.model.ts';
import { useThemeChoice } from '../themes/theme-choice.hook.ts';
import { themesAtom } from '../themes/themes.store.ts';
import { type ImportRow, importRows } from './vscode-import.model.ts';
import { takeSettingsAtom, vscodeImportAtom } from './vscode-import.store.ts';
import styles from './VscodeImport.module.css';

const GROUPS = ['look', 'editor', 'files', 'terminal'] as const;

/** The name of a setting, as the settings of the app say it. */
const labelsOf = ({
	editorSettings: editor,
	fileSettings: files,
	fonts,
	settings: terminal,
	vscodeImport,
}: AppTexts): Record<string, string> => ({
	'editor.activeLine': editor.activeLine,
	'editor.cursorBlink': editor.cursorBlink,
	'editor.cursorStyle': editor.cursorStyle,
	'editor.cursorWidth': editor.cursorWidth,
	'editor.fontFamily': editor.font,
	'editor.fontLigatures': editor.ligatures,
	'editor.fontSize': editor.fontSize,
	'editor.fontWeight': editor.fontWeight,
	'editor.indentGuides': editor.indentGuides,
	'editor.insertFinalNewline': editor.insertFinalNewline,
	'editor.letterSpacing': editor.letterSpacing,
	'editor.lineHeight': editor.lineHeight,
	'editor.lineNumbers': editor.lineNumbers,
	'editor.nesting': files.nesting,
	'editor.paddingTop': editor.paddingTop,
	'editor.rainbowBrackets': editor.rainbowBrackets,
	'editor.tabSize': editor.tabSize,
	'editor.trimFinalNewlines': editor.trimFinalNewlines,
	'editor.trimTrailingWhitespace': editor.trimTrailingWhitespace,
	'editor.wrap': editor.wrap,
	'editor.wrapIndent': editor.wrapIndent,
	'terminal.copyOnSelect': terminal.copyOnSelect,
	'terminal.cursorBlink': terminal.cursorBlink,
	'terminal.cursorStyle': terminal.cursorStyle,
	'terminal.fontFamily': fonts.font,
	'terminal.fontLigatures': fonts.ligatures,
	'terminal.fontSize': fonts.fontSize,
	'terminal.fontWeight': fonts.fontWeight,
	'terminal.fontWeightBold': fonts.fontWeightBold,
	'terminal.letterSpacing': fonts.letterSpacing,
	'terminal.lineHeight': fonts.lineHeight,
	'terminal.scrollback': terminal.scrollback,
	'terminal.scrollSpeed': terminal.scrollSpeed,
	theme: vscodeImport.theme,
	'window.zoom': fonts.zoom,
});

/** A value of a setting, as a person reads it. */
const useValueText = () => {
	const { editorSettings, fileSettings, vscodeImport } = useAppTexts();
	const names: Record<string, Readonly<Record<string, string>>> = {
		'editor.cursorBlink': editorSettings.cursorBlinks,
		'editor.cursorStyle': editorSettings.cursorStyles,
		'editor.nesting': fileSettings.nestings,
		'editor.wrapIndent': editorSettings.wrapIndents,
		'terminal.cursorStyle': editorSettings.cursorStyles,
	};

	return (id: string, value: ImportRow['now']) => {
		if (typeof value === 'boolean')
			return value ? vscodeImport.on : vscodeImport.off;
		if (id === 'window.zoom') return `${Math.round(Number(value) * 100)} %`;
		if (id.endsWith('.fontFamily'))
			return primaryFont(String(value)) || vscodeImport.none;

		return names[id]?.[value] ?? String(value);
	};
};

interface Found {
	factory: Config;
	profiles: EditorProfile[];
}

/** What a profile has in another way, each with its box. */
const Choices = ({
	found: { factory, profiles },
	onDone,
}: {
	found: Found;
	onDone: () => void;
}) => {
	const app = useAppTexts();
	const texts = app.vscodeImport;
	const config = useAtomValue(configAtom);
	const themes = useAtomValue(themesAtom);
	const take = useSetAtom(takeSettingsAtom);
	const { current } = useThemeChoice(useTheme().resolvedTheme);
	const [profileId, setProfileId] = useState(profiles[0]?.id);
	// only what the person turned round: the rest is as it is suggested
	const [turned, setTurned] = useState<Readonly<Record<string, boolean>>>({});
	const textOf = useValueText();
	const profile = profiles.find(({ id }) => id === profileId);

	if (!config || !profile)
		return <p className={styles.note}>{texts.missing}</p>;

	const rows = importRows(profile, {
		config,
		factory,
		theme: { id: current.id, name: current.theme.name },
		themes,
	});
	const labels = labelsOf(app);
	const isTaken = (row: ImportRow) => turned[row.id] ?? row.isSuggested;
	const taken = rows.filter(isTaken);
	const apply = async () => {
		onDone();

		try {
			const undo = await take(taken);

			toast(texts.done(taken.length), {
				action: { label: texts.undo, onSelect: () => void undo() },
				duration: 12_000,
				tone: 'success',
			});
		} catch (error) {
			toast(errorWords(error), { tone: 'danger' });
		}
	};

	return (
		<>
			<div className={styles.profile}>
				{profiles.length > 1 ? (
					<Select
						aria-label={texts.profile}
						onChange={(event) => {
							setProfileId(event.target.value);
							setTurned({});
						}}
						options={profiles.map(({ id, name }) => ({
							label: name || texts.usual,
							value: id,
						}))}
						value={profile.id}
					/>
				) : (
					<span />
				)}
				<Button
					disabled={taken.length === 0}
					onClick={() => void apply()}
				>
					{texts.take(taken.length)}
				</Button>
			</div>
			{rows.length === 0 ? (
				<p className={styles.note}>{texts.same}</p>
			) : (
				<table className={styles.table}>
					<thead>
						<tr>
							<th scope='col'>{texts.setting}</th>
							<th scope='col'>{texts.now}</th>
							<th scope='col'>{texts.next}</th>
						</tr>
					</thead>
					<tbody>
						{GROUPS.map((group) => {
							const own = rows.filter(
								(row) => row.group === group,
							);

							return (
								own.length > 0 && (
									<Fragment key={group}>
										<tr>
											<th colSpan={3} scope='colgroup'>
												{texts.groups[group]}
											</th>
										</tr>
										{own.map((row) => (
											<tr key={row.id}>
												<td>
													<Checkbox
														checked={isTaken(row)}
														onChange={(event) =>
															setTurned({
																...turned,
																[row.id]:
																	event.target
																		.checked,
															})
														}
													>
														{labels[row.id]}
													</Checkbox>
												</td>
												<td className={styles.now}>
													{textOf(row.id, row.now)}
												</td>
												<td className={styles.next}>
													{textOf(row.id, row.next)}
												</td>
											</tr>
										))}
									</Fragment>
								)
							);
						})}
					</tbody>
				</table>
			)}
			<p className={styles.note}>{texts.others(profile.others)}</p>
		</>
	);
};

/** Reads VS Code when it opens, and lets go of what it read when it closes. */
const Reader = ({ onDone }: { onDone: () => void }) => {
	const texts = useAppTexts().vscodeImport;
	const [found, setFound] = useState<Found>();

	useEffect(() => {
		let isCurrent = true;

		void (async () => {
			const [factory, profiles] = await Promise.all([
				ipc().configFactory(),
				ipc()
					.vscodeProfiles()
					.catch(() => []),
			]);

			if (isCurrent) setFound({ factory, profiles });
		})();

		return () => {
			isCurrent = false;
		};
	}, []);

	return found ? (
		<Choices found={found} onDone={onDone} />
	) : (
		<Spinner label={texts.reading} />
	);
};

/**
 * What the person set in VS Code beside what the app has, to take the parts they want.
 *
 * @returns the dialog; nothing until it is asked for
 */
export const VscodeImport = () => {
	const texts = useAppTexts().vscodeImport;
	const [isOpen, setOpen] = useAtom(vscodeImportAtom);

	return (
		<Dialog
			description={texts.hint}
			onOpenChange={setOpen}
			open={isOpen}
			size='lg'
			title={texts.title}
		>
			{isOpen && <Reader onDone={() => setOpen(false)} />}
		</Dialog>
	);
};
