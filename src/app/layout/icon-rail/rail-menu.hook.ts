import { type IconName } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { MENU_ICONS } from '../../features/menus/menu-icons.ts';
import { type MenuItem } from '../../features/menus/menu.model.ts';
import { useAppActions } from '../../features/shortcuts/actions.hook.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type WindowConfig } from '../../ipc/ipc.model.ts';
import { configOf, updateConfigAtom } from '../../store/config.store.ts';
import { type Side, VIEW_IDS, type ViewId } from '../layout.model.ts';
import { useMoveMenu } from '../side-bar/move-menu.hook.ts';
import { VIEW_ICONS } from '../side-bar/ViewButton.tsx';

/** What the foot of the rail offers: the views of the bars, and the flows. */
export type RailTool = 'flows' | ViewId;

export const RAIL_TOOLS: readonly RailTool[] = [...VIEW_IDS, 'flows'];

/** The icon of each, the one its button has. */
export const RAIL_ICONS: Record<RailTool, IconName> = {
	...VIEW_ICONS,
	flows: 'workflow',
};

const TABS = ['rail', 'side', 'top'] as const;

const TABS_ICONS = {
	rail: MENU_ICONS.tabsRail,
	side: MENU_ICONS.tabsSide,
	top: MENU_ICONS.tabsTop,
} as const;

/**
 * The views at the foot of the rail of icons as the person left them, and the menu that
 * changes it: which ones show, whether they fold into one button, how the rail opens and
 * where the tabs are.
 *
 * @returns what is hidden, whether they are folded, and what gives the menu
 */
export const useRailMenu = () => {
	const texts = useAppTexts();
	const actions = useAppActions();
	const window = useAtomValue(configOf('window'))?.window;
	const update = useSetAtom(updateConfigAtom);
	const moveMenu = useMoveMenu();
	const hidden = window?.rail?.hidden ?? [];
	const isCollapsed = window?.rail?.collapsed === true;
	const isAutoHidden = !isCollapsed && window?.rail?.autoHide === true;
	const names: Record<RailTool, string> = {
		...texts.layout.views,
		flows: texts.flows.title,
	};
	const setWindow = (change: Partial<WindowConfig>) =>
		void update((current) => ({
			...current,
			window: { ...current.window, ...change },
		}));
	const setRail = (change: Partial<WindowConfig['rail']>) =>
		setWindow({
			rail: {
				autoHide: isAutoHidden,
				collapsed: isCollapsed,
				hidden,
				...change,
			},
		});
	const toggle = (tool: RailTool) =>
		setRail({
			hidden: hidden.includes(tool)
				? hidden.filter((other) => other !== tool)
				: [...hidden, tool],
		});

	/**
	 * The menu of the foot of the rail.
	 *
	 * @param tool - the button it was asked on, if it was on one
	 * @param side - the bar that view is in
	 *
	 * @returns its items
	 */
	const menu = (tool?: RailTool, side?: Side): MenuItem[] => [
		...(tool && tool !== 'flows'
			? ([
					{
						icon: MENU_ICONS.moveTo,
						items: moveMenu(tool, side),
						label: texts.layout.rails.moveTo(names[tool]),
						type: 'submenu',
					},
					{ type: 'separator' },
				] satisfies MenuItem[])
			: []),
		{
			items: RAIL_TOOLS.map((one) => ({
				id: `show:${one}`,
				checked: !hidden.includes(one),
				icon: RAIL_ICONS[one],
				label: names[one],
				onSelect: () => toggle(one),
			})),
			label: texts.layout.rails.shown,
			type: 'group',
		},
		{ type: 'separator' },
		{
			id: 'collapse',
			checked: isCollapsed,
			icon: MENU_ICONS.collapseAll,
			label: texts.layout.rails.collapse,
			onSelect: () =>
				setRail({ autoHide: false, collapsed: !isCollapsed }),
		},
		{
			id: 'auto-hide',
			checked: isAutoHidden,
			icon: MENU_ICONS.collapse,
			label: texts.layout.rails.autoHide,
			onSelect: () =>
				setRail({ autoHide: !isAutoHidden, collapsed: false }),
		},
		{
			id: 'hover',
			checked: window?.railHover !== false,
			icon: MENU_ICONS.hover,
			label: texts.layout.rails.hover,
			onSelect: () =>
				setWindow({ railHover: window?.railHover === false }),
		},
		{
			icon: MENU_ICONS.layout,
			items: TABS.map((tabs) => ({
				id: `tabs:${tabs}`,
				checked: (window?.tabs ?? 'rail') === tabs,
				icon: TABS_ICONS[tabs],
				label: texts.layout.rails.tabs[tabs],
				onSelect: () => setWindow({ tabs }),
			})),
			label: texts.layout.rails.tabsTitle,
			type: 'submenu',
		},
		{ type: 'separator' },
		{
			id: 'configure',
			icon: MENU_ICONS.configure,
			label: texts.layout.rails.configure,
			onSelect: () => actions.settings('tabs'),
		},
	];

	return { hidden, isAutoHidden, isCollapsed, menu, names, setRail };
};
