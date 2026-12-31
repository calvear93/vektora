import { getDefaultStore } from 'jotai';
import { type AppTexts } from '../../i18n/en.ts';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { type MenuItem } from '../menus/menu.model.ts';
import {
	browserAvailableAtom,
	openOutside,
	openPageAtom,
} from './browser.store.ts';

/**
 * What can be done with a link.
 *
 * @param url - the link
 * @param texts - the words of the browser
 *
 * @returns its entries
 */
export const linkItems = (
	url: string,
	texts: AppTexts['browser'],
): MenuItem[] => {
	const { get, set } = getDefaultStore();
	const isPage = /^https?:/iu.test(url);

	return [
		...(isPage && get(browserAvailableAtom)
			? [
					{
						id: 'link-here',
						icon: MENU_ICONS.browseHere,
						label: texts.openHere,
						onSelect: () => void set(openPageAtom, url),
					},
				]
			: []),
		{
			id: 'link-open',
			icon: MENU_ICONS.browse,
			label: isPage ? texts.openOutside : texts.openMail,
			onSelect: () => openOutside(url),
		},
		{
			id: 'link-copy',
			icon: MENU_ICONS.copyLink,
			label: texts.copyLink,
			onSelect: () => void navigator.clipboard.writeText(url),
		},
	];
};
