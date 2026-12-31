import { TabMark } from '../../features/workspace/tabs/TabMark.tsx';
import { VIEW_ICONS } from '../side-bar/ViewButton.tsx';
import { Button, Tooltip } from '#libs/ui-core';
import { useAtomValue, useSetAtom } from 'jotai';
import { MENU_ICONS } from '../../features/menus/menu-icons.ts';
import { showMenu } from '../../features/menus/menu.model.ts';
import { shortcutLabel } from '../../features/shortcuts/keybindings.ts';
import { tabTitle } from '../../features/workspace/tabs.model.ts';
import { workspaceAtom } from '../../features/workspace/workspace.store.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { configOf } from '../../store/config.store.ts';
import { isViewId, type Side, SIDES } from '../layout.model.ts';
import {
	resetLayoutAtom,
	showItemAtom,
	shownInBarsAtom,
	sideBarsAtom,
	toggleBarAtom,
} from '../layout.store.ts';

/** The shortcut of each bar, by the name of its action. */
const ACTIONS = {
	bottom: 'toggleBottomBar',
	left: 'toggleLeftBar',
	right: 'toggleRightBar',
} as const;

/**
 * What opens and closes the bars around what is worked on, each on what it showed
 * last. A right click tells what is in it. Something dragged can be let go on them.
 *
 * @returns the three buttons
 */
export const BarButtons = () => {
	const texts = useAppTexts().layout;
	const bars = useAtomValue(sideBarsAtom);
	const shown = useAtomValue(shownInBarsAtom);
	const { tabs } = useAtomValue(workspaceAtom);
	const keys = useAtomValue(configOf('keybindings'))?.keybindings ?? {};
	const toggle = useSetAtom(toggleBarAtom);
	const show = useSetAtom(showItemAtom);
	const reset = useSetAtom(resetLayoutAtom);
	const nameOf = (item: string) => {
		if (isViewId(item)) return texts.views[item];

		const tab = tabs.find(({ id }) => id === item);

		return tab ? tabTitle(tab) : '';
	};
	const markOf = (item: string) => {
		if (isViewId(item)) return { icon: VIEW_ICONS[item] };

		const tab = tabs.find(({ id }) => id === item);

		return tab
			? { leading: <TabMark size={20} tab={tab} /> }
			: { icon: MENU_ICONS.open };
	};
	const hint = (side: Side) => {
		const shortcut = shortcutLabel(keys[ACTIONS[side]]);
		const label = texts.toggle(texts.bar[side]);

		return shortcut ? `${label} (${shortcut})` : label;
	};

	return SIDES.map((side) => {
		const { halves, isOpen } = bars[side];

		return (
			<Tooltip content={hint(side)} describes={false} key={side}>
				<Button
					aria-pressed={isOpen}
					data-bar-button={side}
					icon={isOpen ? `panel-${side}-filled` : `panel-${side}`}
					iconOnly
					onClick={() => toggle(side)}
					onContextMenu={(event) =>
						showMenu(
							event,
							[
								...halves
									.flatMap(({ items }) => items)
									.map((item) => ({
										id: `show:${item}`,
										checked: shown.includes(item),
										label: nameOf(item),
										...markOf(item),
										onSelect: () => show(item),
									})),
								{ type: 'separator' },
								{
									id: 'reset',
									icon: MENU_ICONS.reset,
									label: texts.reset,
									onSelect: () => void reset(),
								},
							],
							{ label: texts.bar[side] },
						)
					}
					size='sm'
					variant='ghost'
				>
					{texts.bar[side]}
				</Button>
			</Tooltip>
		);
	});
};
