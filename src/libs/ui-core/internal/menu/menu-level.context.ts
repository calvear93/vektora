import { createContext } from 'react';

/** The submenu a level of a menu has open. */
export interface OpenSubmenu {
	id: string;
	/** The side of its row it opens at: where the line ends. */
	side: 'left' | 'right';
	/** A key opened it: the focus goes to its first item. The pointer leaves the focus where it is. */
	withFocus: boolean;
}

/** What a level of a menu gives the submenus it holds. */
export interface MenuLevelValue {
	/** The one that is open: one at a time. */
	open: OpenSubmenu | null;
	/** Opens a submenu at once, in the place of the one that was open; `null` closes it. */
	show: (id: string | null, withFocus?: boolean) => void;
}

export const MenuLevelContext = createContext<MenuLevelValue | null>(null);
