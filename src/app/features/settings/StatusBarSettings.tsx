import {
	SegmentedControl,
	SettingsGroup,
	SettingsRow,
	Switch,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import {
	CLAUDE_SHOWN,
	MEMORY_FIGURES,
	readStatusLook,
	type StatusLook,
	ZOOM_SHOWN,
} from '../../layout/status-bar/status-look.model.ts';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';

/**
 * How the status bar tells things. Which ones it has is chosen on the bar itself.
 *
 * @returns the settings of the status bar
 */
export const StatusBarSettings = () => {
	const { statusLook: texts } = useAppTexts().interface;
	const look = readStatusLook(
		useAtomValue(draftOf('window'))?.window.statusBar,
	);
	const updateConfig = useSetAtom(updateDraftAtom);
	const setLook = (change: Partial<StatusLook>) =>
		void updateConfig((current) => ({
			...current,
			window: { ...current.window, statusBar: { ...look, ...change } },
		}));

	return (
		<SettingsGroup title={texts.title}>
			<SettingsRow hint={texts.memoryHint} label={texts.memory}>
				<SegmentedControl
					aria-label={texts.memory}
					onValueChange={(memory) =>
						setLook({ memory: memory as StatusLook['memory'] })
					}
					options={MEMORY_FIGURES.map((value) => ({
						label: texts.memories[value],
						value,
					}))}
					size='sm'
					value={look.memory}
				/>
			</SettingsRow>
			<SettingsRow label={texts.zoom}>
				<SegmentedControl
					aria-label={texts.zoom}
					onValueChange={(zoom) =>
						setLook({ zoom: zoom as StatusLook['zoom'] })
					}
					options={ZOOM_SHOWN.map((value) => ({
						label: texts.zooms[value],
						value,
					}))}
					size='sm'
					value={look.zoom}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.claudeHint} label={texts.claude}>
				<SegmentedControl
					aria-label={texts.claude}
					onValueChange={(claude) =>
						setLook({ claude: claude as StatusLook['claude'] })
					}
					options={CLAUDE_SHOWN.map((value) => ({
						label: texts.claudes[value],
						value,
					}))}
					size='sm'
					value={look.claude}
				/>
			</SettingsRow>
			<SettingsRow label={texts.folder}>
				<Switch
					checked={look.folder}
					onChange={(event) =>
						setLook({ folder: event.target.checked })
					}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};
