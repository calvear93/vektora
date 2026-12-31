/*
 * Where each button of a bar is: at hand in the bar, or in the menu of its end. The
 * person takes them from one to the other.
 */
import { orderTools } from './tool-order.model.ts';

/** The two places a button can be in. */
export type ToolPlace = 'bar' | 'menu';

/** The buttons of each place, in order. */
export type ToolPlaces<T extends string = string> = Readonly<
	Record<ToolPlace, readonly T[]>
>;

/** Everything a bar can have, and what is known of it before the person says. */
export interface ToolSet<T extends string = string> {
	/** The name its order is kept under. */
	bar: string;
	/** Its buttons, as the app orders them. */
	ids: readonly T[];
	/** The ones that are in the menu to begin with. */
	inMenu: readonly T[];
}

/**
 * The name what is in the menu of a bar is kept under, among the orders.
 *
 * @param bar - the name of the bar
 *
 * @returns the name
 */
export const menuOf = (bar: string) => `${bar}:menu`;

/**
 * Where each button is, from what is kept.
 *
 * @param set - the buttons there are
 * @param orders - what is kept of every bar
 *
 * @returns the buttons of each place
 */
export const placesOf = <T extends string>(
	{ bar, ids, inMenu }: ToolSet<T>,
	orders: Readonly<Record<string, readonly string[]>>,
): ToolPlaces<T> => {
	const kept = orders[menuOf(bar)] ?? inMenu;
	const menu = [...new Set(kept)].filter((id): id is T =>
		ids.includes(id as T),
	);

	return {
		bar: orderTools(
			ids.filter((id) => !menu.includes(id)),
			orders[bar],
		),
		menu,
	};
};

/**
 * Takes a button to a place of the bar, or of the menu.
 *
 * @param places - where they are
 * @param id - the one that moves
 * @param to - the place it goes to
 * @param at - which one it is there, counted among the others; the last one without it
 *
 * @returns where they are now; the same when nothing changes
 */
export const takeTool = <T extends string>(
	places: ToolPlaces<T>,
	id: T,
	to: ToolPlace,
	at = Infinity,
): ToolPlaces<T> => {
	const without = (place: ToolPlace) =>
		places[place].filter((other) => other !== id);
	const other: ToolPlace = to === 'bar' ? 'menu' : 'bar';
	const others = without(to);
	const next = {
		[to]: others.toSpliced(Math.max(0, Math.min(others.length, at)), 0, id),
		[other]: without(other),
	} as unknown as ToolPlaces<T>;

	return String(next.bar) === String(places.bar) &&
		String(next.menu) === String(places.menu)
		? places
		: next;
};
