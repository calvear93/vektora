import {
	SegmentedControl,
	SettingsGroup,
	SettingsRow,
	Switch,
} from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { draftOf, updateDraftAtom } from '../../store/config.store.ts';
import {
	readSwitcher,
	SWITCHER_ICONS,
	SWITCHER_STYLES,
	type SwitcherLook,
} from '../workspace/switcher/switcher-look.model.ts';

/**
 * How the switcher of tabs looks.
 *
 * @returns the settings of the switcher
 */
export const SwitcherSettings = () => {
	const { switcherLook: texts } = useAppTexts().interface;
	const look = readSwitcher(
		useAtomValue(draftOf('window'))?.window.switcher,
	);
	const updateConfig = useSetAtom(updateDraftAtom);
	const setLook = (change: Partial<SwitcherLook>) =>
		void updateConfig((current) => ({
			...current,
			window: {
				...current.window,
				switcher: { ...look, ...change },
			},
		}));

	return (
		<SettingsGroup title={texts.title}>
			<SettingsRow hint={texts.hint} label={texts.style}>
				<SegmentedControl
					aria-label={texts.style}
					onValueChange={(style) =>
						setLook({ style: style as SwitcherLook['style'] })
					}
					options={SWITCHER_STYLES.map((value) => ({
						label: texts.styles[value],
						value,
					}))}
					size='sm'
					value={look.style}
				/>
			</SettingsRow>
			<SettingsRow label={texts.icon}>
				<SegmentedControl
					aria-label={texts.icon}
					onValueChange={(icon) =>
						setLook({ icon: icon as SwitcherLook['icon'] })
					}
					options={SWITCHER_ICONS.map((value) => ({
						label: texts.icons[value],
						value,
					}))}
					size='sm'
					value={look.icon}
				/>
			</SettingsRow>
			<SettingsRow label={texts.doing}>
				<Switch
					checked={look.doing}
					onChange={(event) =>
						setLook({ doing: event.target.checked })
					}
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
