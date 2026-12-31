import {
	SegmentedControl,
	SettingsGroup,
	SettingsRow,
	Switch,
	useTheme,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type WindowConfig } from '../../ipc/ipc.model.ts';
import {
	draftConfigAtom,
	configInfoAtom,
	updateDraftAtom,
} from '../../store/config.store.ts';
import {
	MENU_TRANSPARENCY_RANGE,
	readMenuTransparency,
	readTransparency,
	TRANSPARENCY_RANGE,
} from '../window/backdrop.model.ts';
import { PADDING_RANGE, readPadding } from '../window/padding.model.ts';
import { LiveSlider } from './LiveSlider.tsx';

/**
 * How the app looks beyond its theme: what the window is made of and how much of it
 * shows.
 *
 * @returns the settings of the look of the window
 */
export const WindowLookSettings = () => {
	const { interface: texts } = useAppTexts();
	const { reducedTransparency } = useTheme();
	const config = useAtomValue(draftConfigAtom);
	const info = useAtomValue(configInfoAtom);
	// the window of this run is made of a material: what follows needs one
	const hasBackdrop = Boolean(info?.backdrop && info.backdrop !== 'none');
	const updateConfig = useSetAtom(updateDraftAtom);

	if (!config) return null;

	const { agents, window } = config;
	const setWindow = (change: Partial<WindowConfig>) =>
		void updateConfig((current) => ({
			...current,
			window: { ...current.window, ...change },
		}));

	return (
		<>
			<SettingsGroup title={texts.groupWindow}>
				<SettingsRow hint={texts.controlsHint} label={texts.controls}>
					<SegmentedControl
						aria-label={texts.controls}
						onValueChange={(controls) => setWindow({ controls })}
						options={(['auto', 'start', 'end'] as const).map(
							(side) => ({
								label: texts.controlsSides[side],
								value: side,
							}),
						)}
						size='sm'
						value={
							window.controls === 'start' ||
							window.controls === 'end'
								? window.controls
								: 'auto'
						}
					/>
				</SettingsRow>
				<SettingsRow hint={texts.styleHint} label={texts.style}>
					<SegmentedControl
						aria-label={texts.style}
						onValueChange={(style) => setWindow({ style })}
						options={(['flat', 'raised'] as const).map((style) => ({
							label: texts.styles[style],
							value: style,
						}))}
						size='sm'
						value={window.style === 'raised' ? 'raised' : 'flat'}
					/>
				</SettingsRow>
				{/* the glass is turned off in Accessibility, with the switch of the kit
				    (`AppLayout` keeps it in these settings); the saver turns it off too */}
				<SettingsRow
					hint={
						info?.platform === 'windows'
							? window.backdrop === (info.backdrop ?? 'none')
								? texts.backdropHint
								: texts.backdropRestart
							: texts.backdropNone
					}
					label={texts.backdrop}
				>
					<SegmentedControl
						aria-label={texts.backdrop}
						onValueChange={(backdrop) => setWindow({ backdrop })}
						options={(['none', 'mica', 'acrylic'] as const).map(
							(material) => ({
								disabled: info?.platform !== 'windows',
								label: texts.backdrops[material],
								value: material,
							}),
						)}
						size='sm'
						value={
							window.backdrop === 'mica' ||
							window.backdrop === 'acrylic'
								? window.backdrop
								: 'none'
						}
					/>
				</SettingsRow>
				<SettingsRow
					hint={
						hasBackdrop
							? texts.backdropContentHint
							: texts.backdropOff
					}
					label={texts.backdropContent}
				>
					<Switch
						checked={hasBackdrop && window.backdropContent}
						disabled={!hasBackdrop}
						onChange={(event) =>
							setWindow({ backdropContent: event.target.checked })
						}
					/>
				</SettingsRow>
				<SettingsRow
					hint={
						hasBackdrop
							? texts.backdropTransparencyHint
							: texts.backdropOff
					}
					label={texts.backdropTransparency}
				>
					<LiveSlider
						aria-label={texts.backdropTransparency}
						disabled={!hasBackdrop}
						formatValue={(value) => `${value}%`}
						onValueChange={(backdropTransparency) =>
							setWindow({ backdropTransparency })
						}
						showValue
						{...TRANSPARENCY_RANGE}
						value={readTransparency(window.backdropTransparency)}
					/>
				</SettingsRow>
				<SettingsRow
					hint={
						reducedTransparency
							? texts.menuTransparencyOff
							: texts.menuTransparencyHint
					}
					label={texts.menuTransparency}
				>
					<LiveSlider
						aria-label={texts.menuTransparency}
						disabled={reducedTransparency}
						formatValue={(value) => `${value}%`}
						onValueChange={(menuTransparency) =>
							setWindow({ menuTransparency })
						}
						showValue
						{...MENU_TRANSPARENCY_RANGE}
						value={readMenuTransparency(window.menuTransparency)}
					/>
				</SettingsRow>
				<SettingsRow hint={texts.menuIconsHint} label={texts.menuIcons}>
					<SegmentedControl
						aria-label={texts.menuIcons}
						onValueChange={(menuIcons) => setWindow({ menuIcons })}
						options={(['always', 'hover', 'plain'] as const).map(
							(when) => ({
								label: texts.menuIconsWhen[when],
								value: when,
							}),
						)}
						size='sm'
						value={
							window.menuIcons === 'hover' ||
							window.menuIcons === 'plain'
								? window.menuIcons
								: 'always'
						}
					/>
				</SettingsRow>
				<SettingsRow
					hint={texts.contentPaddingHint}
					label={texts.contentPadding}
				>
					<LiveSlider
						aria-label={texts.contentPadding}
						formatValue={(value) => `${value} px`}
						onValueChange={(contentPadding) =>
							setWindow({ contentPadding })
						}
						showValue
						{...PADDING_RANGE}
						value={readPadding(window.contentPadding)}
					/>
				</SettingsRow>
			</SettingsGroup>
		</>
	);
};
