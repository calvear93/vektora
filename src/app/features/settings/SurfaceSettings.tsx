import {
	Button,
	SegmentedControl,
	SettingsGroup,
	SettingsRow,
	Switch,
} from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { configInfoAtom } from '../../store/config.store.ts';
import { useRestart } from '../system/restart.hook.ts';
import { readSmoothScroll, SMOOTH_SCROLLS } from '../terminal/glide.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { useWindowConfig } from './window-config.hook.ts';

/**
 * How the panels of the window are set apart, and how they are scrolled.
 *
 * @returns the settings of the panels and their scroll
 */
export const SurfaceSettings = () => {
	const { interface: texts, vault: restartTexts } = useAppTexts();
	const info = useAtomValue(configInfoAtom);
	const [window, setWindow] = useWindowConfig();
	const smoothScroll = readSmoothScroll(window?.smoothScroll);
	const restart = useRestart(texts.restartMessage);

	if (!window) return null;

	return (
		<SettingsGroup title={texts.groupSurface}>
			<SettingsRow hint={texts.surfaceHint} label={texts.surface}>
				<SegmentedControl
					aria-label={texts.surface}
					onValueChange={(surface) => setWindow({ surface })}
					options={[
						{ label: texts.surfaces.frame, value: 'frame' },
						{ label: texts.surfaces.islands, value: 'islands' },
					]}
					size='sm'
					value={window.surface === 'frame' ? 'frame' : 'islands'}
				/>
			</SettingsRow>
			<SettingsRow hint={texts.scrollbarsHint} label={texts.scrollbars}>
				<Switch
					aria-label={texts.scrollbars}
					checked={window.scrollbars !== 'always'}
					onChange={(event) =>
						setWindow({
							scrollbars: event.target.checked
								? 'auto'
								: 'always',
						})
					}
				/>
			</SettingsRow>
			<SettingsRow
				hint={texts.smoothScrollHint}
				label={texts.smoothScroll}
			>
				{info && smoothScroll !== info.smoothScroll && (
					<Button
						icon='refresh'
						onClick={() => void restart()}
						size='sm'
						variant='outlined'
					>
						{restartTexts.restartNow}
					</Button>
				)}
				<SegmentedControl
					aria-label={texts.smoothScroll}
					onValueChange={(next) => setWindow({ smoothScroll: next })}
					options={SMOOTH_SCROLLS.map((value) => ({
						label: texts.smoothScrolls[value],
						value,
					}))}
					size='sm'
					value={smoothScroll}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};
