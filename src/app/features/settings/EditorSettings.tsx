import {
	Button,
	NumberInput,
	SearchSelect,
	SegmentedControl,
	Select,
	SettingsGroup,
	SettingsRow,
	Switch,
	TagsInput,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type EditorConfig } from '../../ipc/ipc.model.ts';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';
import { CodeView } from '../viewers/code/CodeView.tsx';
import {
	CURSOR_BLINKS,
	CURSOR_STYLES,
	EDITOR_LOOK,
	EDITOR_RANGES,
	lookVariables,
	measureEditors,
	measureOf,
	WRAP_INDENTS,
} from '../viewers/code/editor-look.ts';
import { vscodeImportAtom } from '../vscode-import/vscode-import.store.ts';
import styles from './EditorSettings.module.css';
import { useInstalledFonts } from './fonts.hook.ts';
import {
	primaryFont,
	terminalFontOptions,
	withPrimaryFont,
} from './fonts.model.ts';

/** How many columns a tab may take. */
const TAB_SIZES = [2, 4, 8] as const;

/** The weights a font can be drawn in. */
const WEIGHTS = ['100', '200', '300', '400', '500', '600', '700', '800', '900'];

/** Some code that has what is set here: ligatures, brackets, levels and a long line. */
const SAMPLE = `// TODO: say hello in every language
const accent = '#4f7cff';

export const greet = (name: string, isLoud = false) => {
	if (name !== '' && name.length >= 2) {
		return isLoud ? \`HELLO \${name}!\` : \`Hello, \${name}, it is good to see you here again\`;
	}

	return null;
};
`;

/** The parts these settings are told in. */
export type EditorPart = 'aids' | 'saving' | 'type' | 'view';

/** A name of the settings that is turned on or off. */
type Toggle = {
	[Key in keyof EditorConfig]: EditorConfig[Key] extends boolean
		? Key
		: never;
}[keyof EditorConfig];

const known = <T extends string>(values: readonly T[], value: string) =>
	values.find((one) => one === value) ?? values[0]!;

/**
 * How code is seen and written in every editor: its letters, its cursor, its lines, what
 * Git says in them, and what is done to a text when it is saved.
 *
 * @param props - editor settings props
 * @param props.part - the part on show
 *
 * @returns the settings of the editors
 */
export const EditorSettings = ({ part }: { part: EditorPart }) => {
	const {
		editorSettings: texts,
		fonts: fontTexts,
		vscodeImport: vscode,
	} = useAppTexts();
	const openImport = useSetAtom(vscodeImportAtom);
	const config = useAtomValue(draftOf('editor', 'terminal'));
	const updateConfig = useSetAtom(updateDraftAtom);
	const fonts = useInstalledFonts();

	// the sample follows what is chosen: its lines are measured again
	useEffect(measureEditors, [config]);

	if (!config) return null;

	const { editor, terminal } = config;
	const set = (change: Partial<EditorConfig>) =>
		void updateConfig((current) => ({
			...current,
			editor: { ...current.editor, ...change },
		}));
	const toggle = (name: Toggle) => (
		<Switch
			checked={editor[name]}
			onChange={(event) => set({ [name]: event.target.checked })}
		/>
	);
	const measure = (
		name: keyof typeof EDITOR_RANGES,
		label: string,
		{ step, unit }: { step: number; unit?: string },
	) => (
		<NumberInput
			aria-label={label}
			decimals={step < 0.1 ? 2 : step < 1 ? 1 : 0}
			max={EDITOR_RANGES[name].max}
			min={EDITOR_RANGES[name].min}
			onValueChange={(value) => {
				if (value !== null) set({ [name]: value });
			}}
			step={step}
			stepper
			unit={unit}
			value={measureOf(name, editor[name])}
		/>
	);

	return (
		<>
			{part !== 'saving' && (
				<SettingsGroup className={styles.sample} title={texts.preview}>
					<div
						className={styles.preview}
						data-code-cursor={editor.cursorStyle}
						data-code-look=''
						data-editor-preview=''
						// what it does not say is not taken from the page either
						style={Object.fromEntries(
							Object.entries(
								lookVariables(editor, terminal.fontFamily),
							).map(([name, value]) => [name, value || 'initial']),
						)}
					>
						<CodeView
							isSample
							labels={{ editor: texts.preview }}
							path='preview.ts'
							readOnly={false}
							text={SAMPLE}
						/>
					</div>
				</SettingsGroup>
			)}

			{part === 'type' && (
				<>
					<SettingsGroup title={texts.type}>
						<SettingsRow hint={texts.fontHint} label={texts.font}>
							<SearchSelect
								aria-label={texts.font}
								clearable
								onValueChange={(name) =>
									set({
										fontFamily: name
											? withPrimaryFont(
													editor.fontFamily ||
														terminal.fontFamily,
													name,
												)
											: '',
									})
								}
								options={terminalFontOptions(fonts, {
									monospace: fontTexts.monospace,
									other: fontTexts.otherFonts,
								})}
								placeholder={primaryFont(terminal.fontFamily)}
								value={primaryFont(editor.fontFamily)}
							/>
						</SettingsRow>
						<SettingsRow label={texts.fontSize}>
							{measure('fontSize', texts.fontSize, {
								step: 0.5,
								unit: 'px',
							})}
						</SettingsRow>
						<SettingsRow label={texts.lineHeight}>
							{measure('lineHeight', texts.lineHeight, {
								step: 0.05,
							})}
						</SettingsRow>
						<SettingsRow
							hint={texts.letterSpacingHint}
							label={texts.letterSpacing}
						>
							{measure('letterSpacing', texts.letterSpacing, {
								step: 0.1,
								unit: 'px',
							})}
						</SettingsRow>
						<SettingsRow label={texts.fontWeight}>
							<Select
								aria-label={texts.fontWeight}
								onChange={(event) =>
									set({
										fontWeight: Number(event.target.value),
									})
								}
								options={WEIGHTS.map((value) => ({
									label: value,
									value,
								}))}
								value={String(editor.fontWeight)}
							/>
						</SettingsRow>
						<SettingsRow
							hint={texts.ligaturesHint}
							label={texts.ligatures}
						>
							{toggle('fontLigatures')}
						</SettingsRow>
						<SettingsRow hint={texts.resetHint} label={texts.reset}>
							<Button
								icon='undo'
								onClick={() => set(EDITOR_LOOK)}
								size='sm'
								variant='outlined'
							>
								{texts.reset}
							</Button>
						</SettingsRow>
					</SettingsGroup>
					<SettingsGroup title='Visual Studio Code'>
						<SettingsRow hint={vscode.openHint} label={vscode.open}>
							<Button
								icon='download'
								onClick={() => openImport(true)}
								size='sm'
								variant='outlined'
							>
								{vscode.open}
							</Button>
						</SettingsRow>
					</SettingsGroup>
				</>
			)}

			{part === 'view' && (
				<>
					<SettingsGroup title={texts.cursor}>
						<SettingsRow group label={texts.cursorStyle}>
							<SegmentedControl
								aria-label={texts.cursorStyle}
								onValueChange={(cursorStyle) =>
									set({ cursorStyle })
								}
								options={CURSOR_STYLES.map((value) => ({
									label: texts.cursorStyles[value],
									value,
								}))}
								size='sm'
								value={known(CURSOR_STYLES, editor.cursorStyle)}
							/>
						</SettingsRow>
						{known(CURSOR_STYLES, editor.cursorStyle) === 'bar' && (
							<SettingsRow label={texts.cursorWidth}>
								{measure('cursorWidth', texts.cursorWidth, {
									step: 0.2,
									unit: 'px',
								})}
							</SettingsRow>
						)}
						<SettingsRow group label={texts.cursorBlink}>
							<SegmentedControl
								aria-label={texts.cursorBlink}
								onValueChange={(cursorBlink) =>
									set({ cursorBlink })
								}
								options={CURSOR_BLINKS.map((value) => ({
									label: texts.cursorBlinks[value],
									value,
								}))}
								size='sm'
								value={known(CURSOR_BLINKS, editor.cursorBlink)}
							/>
						</SettingsRow>
						<SettingsRow label={texts.activeLine}>
							{toggle('activeLine')}
						</SettingsRow>
					</SettingsGroup>
					<SettingsGroup title={texts.lines}>
						<SettingsRow hint={texts.wrapHint} label={texts.wrap}>
							{toggle('wrap')}
						</SettingsRow>
						<SettingsRow
							group
							hint={texts.wrapIndentHint}
							label={texts.wrapIndent}
						>
							<SegmentedControl
								aria-label={texts.wrapIndent}
								onValueChange={(wrapIndent) =>
									set({ wrapIndent })
								}
								options={WRAP_INDENTS.map((value) => ({
									label: texts.wrapIndents[value],
									value,
								}))}
								size='sm'
								value={known(WRAP_INDENTS, editor.wrapIndent)}
							/>
						</SettingsRow>
						<SettingsRow label={texts.lineNumbers}>
							{toggle('lineNumbers')}
						</SettingsRow>
						<SettingsRow
							group
							hint={texts.tabSizeHint}
							label={texts.tabSize}
						>
							<SegmentedControl
								aria-label={texts.tabSize}
								onValueChange={(size) =>
									set({ tabSize: Number(size) })
								}
								options={TAB_SIZES.map((size) => ({
									label: String(size),
									value: String(size),
								}))}
								size='sm'
								value={String(editor.tabSize)}
							/>
						</SettingsRow>
						<SettingsRow
							hint={texts.rainbowBracketsHint}
							label={texts.rainbowBrackets}
						>
							{toggle('rainbowBrackets')}
						</SettingsRow>
						<SettingsRow
							hint={texts.rainbowColumnsHint}
							label={texts.rainbowColumns}
						>
							{toggle('rainbowColumns')}
						</SettingsRow>
						<SettingsRow
							hint={texts.indentGuidesHint}
							label={texts.indentGuides}
						>
							{toggle('indentGuides')}
						</SettingsRow>
						<SettingsRow label={texts.paddingTop}>
							{measure('paddingTop', texts.paddingTop, {
								step: 2,
								unit: 'px',
							})}
						</SettingsRow>
					</SettingsGroup>
				</>
			)}

			{part === 'aids' && (
				<>
					<SettingsGroup title={texts.aids}>
						<SettingsRow
							hint={texts.colorSwatchesHint}
							label={texts.colorSwatches}
						>
							{toggle('colorSwatches')}
						</SettingsRow>
						<SettingsRow
							hint={texts.anchorsHint}
							label={texts.anchors}
						>
							{toggle('anchors')}
						</SettingsRow>
						<SettingsRow
							hint={texts.anchorWordsHint}
							label={texts.anchorWords}
						>
							<TagsInput
								aria-label={texts.anchorWords}
								maxTags={20}
								onValueChange={(words) =>
									set({ anchorWords: [...words] })
								}
								size='sm'
								value={editor.anchorWords}
							/>
						</SettingsRow>
					</SettingsGroup>
					<SettingsGroup title={texts.git}>
						<SettingsRow
							hint={texts.inlineChangesHint}
							label={texts.inlineChanges}
						>
							{toggle('inlineChanges')}
						</SettingsRow>
						<SettingsRow
							hint={texts.foldRemovedHint}
							label={texts.foldRemoved}
						>
							{toggle('foldRemoved')}
						</SettingsRow>
						<SettingsRow
							hint={texts.authorInLineHint}
							label={texts.authorInLine}
						>
							{toggle('authorInLine')}
						</SettingsRow>
						<SettingsRow
							hint={texts.authorColumnHint}
							label={texts.authorColumn}
						>
							{toggle('authorColumn')}
						</SettingsRow>
					</SettingsGroup>
				</>
			)}

			{part === 'saving' && (
				<SettingsGroup title={texts.saving}>
					<SettingsRow
						hint={texts.trimTrailingWhitespaceHint}
						label={texts.trimTrailingWhitespace}
					>
						{toggle('trimTrailingWhitespace')}
					</SettingsRow>
					<SettingsRow label={texts.trimFinalNewlines}>
						{toggle('trimFinalNewlines')}
					</SettingsRow>
					<SettingsRow label={texts.insertFinalNewline}>
						{toggle('insertFinalNewline')}
					</SettingsRow>
				</SettingsGroup>
			)}
		</>
	);
};
