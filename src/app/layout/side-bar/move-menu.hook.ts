import { useSetAtom } from 'jotai';
import { MENU_ICONS } from '../../features/menus/menu-icons.ts';
import { type MenuItem } from '../../features/menus/menu.model.ts';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Side, SIDES } from '../layout.model.ts';
import { placeInBarAtom, undockTabAtom } from '../layout.store.ts';

/** The icon of each bar something can be moved to. */
const BARS = {
	bottom: MENU_ICONS.moveToBottom,
	left: MENU_ICONS.moveToLeft,
	right: MENU_ICONS.moveToRight,
} as const;

/**
 * What takes a view or a tab to a bar from a menu: the same places it can be dragged
 * to.
 *
 * @returns what gives the entries, by what moves and the bar it is in
 */
export const useMoveMenu = () => {
	const texts = useAppTexts().layout;
	const place = useSetAtom(placeInBarAtom);
	const undock = useSetAtom(undockTabAtom);

	return (
		item: string,
		from: Side | undefined,
		isTab = false,
	): MenuItem[] => [
		...SIDES.filter((side) => side !== from).map((side): MenuItem => ({
			id: `bar:${side}`,
			icon: BARS[side],
			label: texts.move[side],
			onSelect: () => void place({ item, side }),
		})),
		...(isTab && from
			? ([
					{
						id: 'bar:none',
						icon: MENU_ICONS.takeOut,
						label: texts.undock,
						onSelect: () => undock(item),
					},
				] satisfies MenuItem[])
			: []),
	];
};
