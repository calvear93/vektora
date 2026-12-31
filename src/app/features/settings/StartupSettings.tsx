import {
	SegmentedControl,
	SettingsGroup,
	SettingsRow,
	Switch,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { type Config } from '../../ipc/ipc.model.ts';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';
import { confirmCloseOf } from '../workspace/close-guard.model.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { useWindowConfig } from './window-config.hook.ts';

/** Whether the app stays with no window open, to run the tasks of the person. */
const Background = () => {
	const texts = useAppTexts().tasks;
	const schedule = useAtomValue(draftOf('schedule'))?.schedule;
	const updateConfig = useSetAtom(updateDraftAtom);
	const change = (next: (held: Config) => Partial<Config>) =>
		updateConfig((held) => ({ ...held, ...next(held) }));

	if (!schedule) return null;

	return (
		<SettingsGroup title={texts.background}>
			<SettingsRow hint={texts.trayHint} label={texts.tray}>
				<Switch
					aria-label={texts.tray}
					checked={schedule.keepInTray}
					onChange={(event) =>
						void change((held) => ({
							schedule: {
								keepInTray: event.target.checked,
								// with no tray, starting with the system would
								// only open a window
								autostart:
									event.target.checked &&
									held.schedule.autostart,
							},
						}))
					}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.autostartHint} label={texts.autostart}>
				<Switch
					aria-label={texts.autostart}
					checked={schedule.autostart}
					disabled={!schedule.keepInTray}
					onChange={(event) =>
						void change((held) => ({
							schedule: {
								...held.schedule,
								autostart: event.target.checked,
							},
						}))
					}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};

/**
 * What the app brings back when it opens, what it asks before something closes, and
 * whether it goes on with no window.
 *
 * @returns the settings of how it starts and ends
 */
export const StartupSettings = () => {
	const texts = useAppTexts().interface;
	const [window, setWindow] = useWindowConfig();

	if (!window) return null;

	return (
		<>
			<SettingsGroup title={texts.groupSession}>
				<SettingsRow hint={texts.restoreHint} label={texts.restore}>
					<Switch
						checked={window.restoreTabs}
						onChange={(event) =>
							setWindow({ restoreTabs: event.target.checked })
						}
					/>
				</SettingsRow>
				<SettingsRow
					hint={texts.confirmCloseHint}
					label={texts.confirmClose}
				>
					<SegmentedControl
						aria-label={texts.confirmClose}
						onValueChange={(confirmClose) =>
							setWindow({ confirmClose })
						}
						options={[
							{
								label: texts.confirmCloseRunning,
								value: 'running',
							},
							{
								label: texts.confirmCloseAlways,
								value: 'always',
							},
							{ label: texts.confirmCloseNever, value: 'never' },
						]}
						size='sm'
						value={confirmCloseOf(window.confirmClose)}
					/>
				</SettingsRow>
			</SettingsGroup>
			<Background />
			<SettingsGroup title={texts.groupMemory}>
				<SettingsRow hint={texts.saverHint} label={texts.saver}>
					<Switch
						checked={window.sharedGpuProcess}
						onChange={(event) =>
							setWindow({
								sharedGpuProcess: event.target.checked,
							})
						}
					/>
				</SettingsRow>
			</SettingsGroup>
		</>
	);
};
