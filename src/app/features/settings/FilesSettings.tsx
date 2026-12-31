import { SegmentedControl, SettingsGroup, SettingsRow } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type EditorConfig, type WindowConfig } from '../../ipc/ipc.model.ts';
import { draftConfigAtom, updateDraftAtom } from '../../store/config.store.ts';
import { FilesToolsField } from '../files/FilesToolsField.tsx';
import { FilesLookSettings } from './FilesLookSettings.tsx';

/** When the list of files puts some under another. */
const NESTINGS = ['vscode', 'on', 'off'] as const;

/** When its buttons are seen. */
const TOOLS = ['hover', 'always'] as const;

/**
 * How files are listed, and the buttons of their list.
 *
 * @returns the settings of the files
 */
export const FilesSettings = () => {
	const { fileSettings: texts, toolPlaces: places } = useAppTexts();
	const config = useAtomValue(draftConfigAtom);
	const updateConfig = useSetAtom(updateDraftAtom);

	if (!config) return null;

	const { editor } = config;
	const setEditor = (change: Partial<EditorConfig>) =>
		void updateConfig((current) => ({
			...current,
			editor: { ...current.editor, ...change },
		}));
	const setLook = (change: Partial<WindowConfig>) =>
		void updateConfig((current) => ({
			...current,
			window: { ...current.window, ...change },
		}));
	return (
		<>
			<FilesLookSettings />
			<SettingsGroup title={texts.listTitle}>
				<SettingsRow hint={texts.nestingHint} label={texts.nesting}>
					<SegmentedControl
						aria-label={texts.nesting}
						onValueChange={(nesting) => setEditor({ nesting })}
						options={NESTINGS.map((value) => ({
							label: texts.nestings[value],
							value,
						}))}
						size='sm'
						value={
							NESTINGS.find(
								(value) => value === editor.nesting,
							) ?? 'vscode'
						}
					/>
				</SettingsRow>
				<SettingsRow hint={texts.toolsHint} label={texts.tools}>
					<SegmentedControl
						aria-label={texts.tools}
						onValueChange={(filesTools) => setLook({ filesTools })}
						options={TOOLS.map((value) => ({
							label: texts.toolsSeen[value],
							value,
						}))}
						size='sm'
						value={
							config.window.filesTools === 'always'
								? 'always'
								: 'hover'
						}
					/>
				</SettingsRow>
			</SettingsGroup>

			<SettingsGroup title={places.title}>
				<FilesToolsField hint={places.hint} />
			</SettingsGroup>
		</>
	);
};
