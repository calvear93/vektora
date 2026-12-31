import { ShortcutDialog } from '../features/agents/bar/ShortcutDialog.tsx';
import { SettingsDialog, useTexts } from '#libs/ui-core';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { AgentsBoard } from '../features/agents/board/AgentsBoard.tsx';
import { ApiDialogs } from '../features/api/ApiDialogs.tsx';
import { Drafts } from '../features/drafts/Drafts.tsx';
import { boardAtom } from '../features/board/boards.store.ts';
import { ExportDialog } from '../features/data/export/ExportDialog.tsx';
import { ExportsDialog } from '../features/data/export/ExportsDialog.tsx';
import { TidyRuns } from '../features/data/TidyRuns.tsx';
import { FlowsBoard } from '../features/flows/board/FlowsBoard.tsx';
import { HistoryBoard } from '../features/history/HistoryBoard.tsx';
import { IconPickDialog } from '../features/look/IconPickDialog.tsx';
import { PromptsBoard } from '../features/prompts/PromptsBoard.tsx';
import { TabConfigDialog } from '../features/tab-config/TabConfigDialog.tsx';
import { SaveProfileDialog } from '../features/settings/SaveProfileDialog.tsx';
import { settingEntries } from '../features/settings/settings-index.ts';
import { useSettingsChanges } from '../features/settings/settings-changes.hook.ts';
import { useSettingsSections } from '../features/settings/sections.hook.tsx';
import { usePendingChanges } from '../features/settings/pending-changes.hook.tsx';
import {
	closeSettingsAtom,
	settingsOpenAtom,
} from '../features/settings/settings-draft.store.ts';
import {
	settingsSectionAtom,
	settingsTargetAtom,
} from '../features/shortcuts/actions.hook.ts';
import { RunsDialog } from '../features/tasks/RunsDialog.tsx';
import { ThemeDialog } from '../features/themes/ThemeDialog.tsx';
import { ThemesBoard } from '../features/themes/ThemesBoard.tsx';
import { SecretDialog } from '../features/variables/SecretDialog.tsx';
import { VariablesDialog } from '../features/variables/VariablesDialog.tsx';
import { VscodeImport } from '../features/vscode-import/VscodeImport.tsx';
import { useAppTexts } from '../i18n/texts.hook.ts';
import { TabColorDialog } from '../features/workspace/tabs/TabColorDialog.tsx';

/** The dialog of the settings, on the category or the option it was opened for. */
const Settings = () => {
	const texts = useAppTexts();
	const kit = useTexts();
	const entries = settingEntries(texts, kit.settings);
	const { pending, sections } = usePendingChanges(
		entries,
		useSettingsChanges(useSettingsSections(), entries),
	);
	const isOpen = useAtomValue(settingsOpenAtom);
	const close = useSetAtom(closeSettingsAtom);
	const [section, setSection] = useAtom(settingsSectionAtom);
	const [target, setTarget] = useAtom(settingsTargetAtom);

	return (
		<SettingsDialog
			defaultSection={section}
			entries={entries}
			// opened on a category or on an option, it is a new dialog: it starts there
			key={`${section ?? 'settings'}:${target ?? ''}`}
			labels={texts.settings.window}
			onOpenChange={async (isNowOpen) => {
				if (isNowOpen) return;

				// what is still in a field is a change too
				if (document.activeElement instanceof HTMLElement)
					document.activeElement.blur();
				if (!(await close())) return;

				setSection(undefined);
				setTarget(undefined);
			}}
			open={isOpen}
			pending={pending}
			sections={sections}
			target={target}
		/>
	);
};

/** The window that is open over the app, when one is. */
const Boards = () => {
	const board = useAtomValue(boardAtom);

	return (
		<>
			{board === 'agents' && <AgentsBoard />}
			{board === 'flows' && <FlowsBoard />}
			{board === 'history' && <HistoryBoard />}
			{board === 'prompts' && <PromptsBoard />}
			{board === 'themes' && <ThemesBoard />}
		</>
	);
};

/**
 * Every dialog of the window, each closed until something opens it. Their code is read
 * after the window is on show.
 *
 * @returns dialogs
 */
export const Dialogs = () => (
	<>
		<SaveProfileDialog />
		<TabColorDialog />
		<IconPickDialog />
		<RunsDialog />
		<Settings />
		<TabConfigDialog />
		<ShortcutDialog />
		<VariablesDialog />
		<SecretDialog />
		<ThemeDialog />
		<ApiDialogs />
		<Drafts />
		<VscodeImport />
		<TidyRuns />
		<ExportDialog />
		<ExportsDialog />
		<Boards />
	</>
);
