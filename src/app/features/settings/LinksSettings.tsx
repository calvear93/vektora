import {
	Button,
	SegmentedControl,
	SettingsGroup,
	SettingsRow,
} from '#libs/ui-core';
import { LINK_PLACES, linkPlaceOf } from '../browser/browser.model.ts';
import { useClearPages } from '../browser/clear-pages.hook.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { useWindowConfig } from './window-config.hook.ts';

/**
 * Where a link opens, and what the pages opened in the app left here.
 *
 * @returns the settings of the links
 */
export const LinksSettings = () => {
	const { browser } = useAppTexts();
	const clearPages = useClearPages();
	const [window, setWindow] = useWindowConfig();

	if (!window) return null;

	return (
		<SettingsGroup title={browser.links}>
			<SettingsRow hint={browser.openInHint} label={browser.openIn}>
				<SegmentedControl
					aria-label={browser.openIn}
					onValueChange={(openLinks) => setWindow({ openLinks })}
					options={LINK_PLACES.map((value) => ({
						label: browser.places[value],
						value,
					}))}
					size='sm'
					value={linkPlaceOf(window.openLinks)}
				/>
			</SettingsRow>
			<SettingsRow hint={browser.clearHint} label={browser.clear}>
				<Button
					icon='trash'
					onClick={() => void clearPages()}
					size='sm'
					variant='outlined'
				>
					{browser.clearNow}
				</Button>
			</SettingsRow>
		</SettingsGroup>
	);
};
