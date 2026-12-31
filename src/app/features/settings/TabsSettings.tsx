import {
	SegmentedControl,
	SettingsGroup,
	SettingsRow,
	Switch,
} from '#libs/ui-core';
import { type WindowConfig } from '../../ipc/ipc.model.ts';
import { readTabsLayout } from '../workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { useWindowConfig } from './window-config.hook.ts';

/** What the views of the rail do; one thing at a time. */
const VIEWS = ['shown', 'folded', 'hover'] as const;

/**
 * Where the tabs are, and what the bar of icons does.
 *
 * @returns the settings of where the tabs are
 */
export const TabsLayoutSettings = () => {
	const texts = useAppTexts().interface;
	const [window, setWindow] = useWindowConfig();

	if (!window) return null;

	const tabs = readTabsLayout(window.tabs);
	const hidden = window.rail?.hidden ?? [];
	const isCollapsed = window.rail?.collapsed === true;
	const isAutoHidden = !isCollapsed && window.rail?.autoHide === true;
	const setRail = (rail: Omit<WindowConfig['rail'], 'hidden'>) =>
		setWindow({ rail: { hidden, ...rail } });

	return (
		<SettingsGroup title={texts.groupTabs}>
			<SettingsRow hint={texts.tabsHint} label={texts.tabs}>
				<SegmentedControl
					aria-label={texts.tabs}
					onValueChange={(next) => setWindow({ tabs: next })}
					options={[
						{ label: texts.tabsRail, value: 'rail' },
						{ label: texts.tabsSide, value: 'side' },
						{ label: texts.tabsTop, value: 'top' },
					]}
					size='sm'
					value={tabs}
				/>
			</SettingsRow>
			{tabs === 'rail' && (
				<SettingsRow hint={texts.railHoverHint} label={texts.railHover}>
					<Switch
						aria-label={texts.railHover}
						checked={window.railHover}
						onChange={(event) =>
							setWindow({ railHover: event.target.checked })
						}
					/>
				</SettingsRow>
			)}
			{tabs === 'rail' && (
				<SettingsRow
					hint={texts.railViewsHint}
					label={texts.railViews}
				>
					<SegmentedControl
						aria-label={texts.railViews}
						onValueChange={(next) =>
							setRail({
								autoHide: next === 'hover',
								collapsed: next === 'folded',
							})
						}
						options={VIEWS.map((value) => ({
							label: texts.railViewsAs[value],
							value,
						}))}
						size='sm'
						value={
							isCollapsed
								? 'folded'
								: isAutoHidden
									? 'hover'
									: 'shown'
						}
					/>
				</SettingsRow>
			)}
		</SettingsGroup>
	);
};

/**
 * What the icon of a tab tells.
 *
 * @returns the settings of the icons of the tabs
 */
export const TabIconsSettings = () => {
	const texts = useAppTexts().interface;
	const [window, setWindow] = useWindowConfig();

	if (!window) return null;

	return (
		<SettingsGroup title={texts.groupTabIcons}>
			<SettingsRow
				hint={texts.terminalTabIconHint}
				label={texts.terminalTabIcon}
			>
				<Switch
					checked={window.terminalTabIcon}
					onChange={(event) =>
						setWindow({ terminalTabIcon: event.target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow
				hint={texts.agentTabIconHint}
				label={texts.agentTabIcon}
			>
				<Switch
					checked={window.agentTabIcon}
					onChange={(event) =>
						setWindow({ agentTabIcon: event.target.checked })
					}
				/>
			</SettingsRow>
			<SettingsRow
				hint={texts.claudeTabIconHint}
				label={texts.claudeTabIcon}
			>
				<Switch
					checked={window.claudeTabIcon}
					onChange={(event) =>
						setWindow({ claudeTabIcon: event.target.checked })
					}
				/>
			</SettingsRow>
		</SettingsGroup>
	);
};
