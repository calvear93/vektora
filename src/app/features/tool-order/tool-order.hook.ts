import { atom, useAtomValue, useSetAtom } from 'jotai';
import {
	type KeyboardEvent as ReactKeyboardEvent,
	type PointerEvent as ReactPointerEvent,
	useState,
} from 'react';
import {
	configOf,
	draftOf,
	updateConfigAtom,
	updateDraftAtom,
} from '../../store/config.store.ts';
import { type Config } from '../../ipc/ipc.model.ts';
import { pressToDrag } from '../drag/drag-press.ts';
import {
	moveTool,
	orderTools,
	placeBeside,
	readToolOrders,
} from './tool-order.model.ts';
import {
	menuOf,
	placesOf,
	type ToolPlaces,
	type ToolSet,
} from './tool-places.model.ts';

/** Where the orders were kept before they were a setting. */
const FORMER_PLACE = 'vektora.tool-orders';

/** The order the person gave to the buttons of each bar, by the name of the bar. */
const toolOrdersAtom = atom((get) =>
	readToolOrders(get(configOf('window'))?.window.toolOrders),
);

/** Keeps the order of a bar in the settings. */
const keepToolOrderAtom = atom(
	null,
	(_get, set, bar: string, order: string[]) =>
		set(updateConfigAtom, (current) => ({
			...current,
			window: {
				...current.window,
				toolOrders: {
					...readToolOrders(current.window.toolOrders),
					[bar]: order,
				},
			},
		})),
);

const withPlaces =
	(bar: string, places: ToolPlaces | null) =>
		(current: Config): Config => {
			const {
				[bar]: _order,
				[menuOf(bar)]: _menu,
				...others
			} = readToolOrders(current.window.toolOrders);

			return {
				...current,
				window: {
					...current.window,
					toolOrders: {
						...others,
						...(places && {
							[bar]: [...places.bar],
							[menuOf(bar)]: [...places.menu],
						}),
					},
				},
			};
		};

/** Keeps where the buttons of a bar are; nothing puts them as the app has them. */
export const keepToolPlacesAtom = atom(
	null,
	(_get, set, bar: string, places: ToolPlaces | null) =>
		set(updateConfigAtom, withPlaces(bar, places)),
);

/** The same from the settings, where it waits to be applied. */
export const keepDraftPlacesAtom = atom(
	null,
	(_get, set, bar: string, places: ToolPlaces | null) =>
		set(updateDraftAtom, withPlaces(bar, places)),
);

/**
 * Where the person has each button of a bar: at hand, or in its menu.
 *
 * @param set - the buttons there are
 *
 * @returns the buttons of each place
 */
export const useToolPlaces = <T extends string>(set: ToolSet<T>) =>
	placesOf(set, useAtomValue(toolOrdersAtom));

/**
 * The same as the settings show it, with what is not applied yet.
 *
 * @param set - the buttons there are
 *
 * @returns the buttons of each place
 */
export const useDraftPlaces = <T extends string>(set: ToolSet<T>) =>
	placesOf(
		set,
		readToolOrders(useAtomValue(draftOf('window'))?.window.toolOrders),
	);

/** Takes to the settings, once, the orders that were kept apart from them. */
export const takeFormerOrdersAtom = atom(null, async (_get, set) => {
	const former = localStorage.getItem(FORMER_PLACE);

	if (former === null) return;

	let orders: Record<string, string[]> = {};

	try {
		orders = readToolOrders(JSON.parse(former));
	} catch {
		// what cannot be read is an order that was lost already
	}

	// what the settings say counts over it
	await set(updateConfigAtom, (current) => ({
		...current,
		window: {
			...current.window,
			toolOrders: {
				...orders,
				...readToolOrders(current.window.toolOrders),
			},
		},
	}));
	localStorage.removeItem(FORMER_PLACE);
});

/** What a button of a bar takes to be moved by the person. */
export interface ToolHandle {
	'data-tool': string;
	/** While it is the one being dragged. */
	'data-tool-dragged'?: '';
	onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
	onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
}

/**
 * The buttons of a bar, in the order the person left them, and what lets each be moved:
 * dragged along the bar, or with Alt+Shift and an arrow. The others make room as it goes,
 * Escape puts it back, and the order is remembered.
 *
 * @param bar - the name the order is kept under
 * @param ids - the buttons of the bar, as the app orders them
 * @param axis - the way the bar goes
 * @param onPutAway - told of a button that is let go over the menu of the bar, the
 *   element beside it that says `data-tool-menu`
 *
 * @returns the buttons in order, and what each one takes
 */
export const useToolOrder = <T extends string>(
	bar: string,
	ids: readonly T[],
	axis: 'x' | 'y' = 'x',
	onPutAway?: (id: T) => void,
) => {
	const orders = useAtomValue(toolOrdersAtom);
	const keepOrder = useSetAtom(keepToolOrderAtom);
	// the order it has while a button goes along the bar: it is kept when it is left
	const [moving, setMoving] = useState<readonly T[] | null>(null);
	const [dragged, setDragged] = useState<string | null>(null);
	const ordered = moving ?? orderTools(ids, orders[bar]);
	const keep = (next: readonly T[]) => {
		if (next !== ordered) void keepOrder(bar, [...next]);
	};

	const handle = (id: T): ToolHandle => ({
		'data-tool': id,
		...(dragged === id && { 'data-tool-dragged': '' as const }),
		onKeyDown: (event) => {
			const back = axis === 'x' ? 'ArrowLeft' : 'ArrowUp';
			const forth = axis === 'x' ? 'ArrowRight' : 'ArrowDown';

			if (!event.altKey || !event.shiftKey) return;
			if (event.key !== back && event.key !== forth) return;

			event.preventDefault();
			event.stopPropagation();
			keep(
				moveTool(
					ordered,
					id,
					ordered.indexOf(id) + (event.key === back ? -1 : 1),
				),
			);
		},
		onPointerDown: (event) => {
			const button = event.currentTarget;
			const first = ordered;
			let now: readonly T[] = ordered;
			const menu = onPutAway
				? button
						.closest('[data-tool-bar]')
						?.parentElement?.querySelector<HTMLElement>(
							'[data-tool-menu]',
						)
				: undefined;
			let isOverMenu = false;

			pressToDrag(event, button, {
				onStart: () => setDragged(id),
				onEnd: (isDropped) => {
					setDragged(null);
					menu?.removeAttribute('data-tool-over');
					if (isDropped && isOverMenu) {
						setMoving(null);
						onPutAway?.(id);

						return;
					}
					// called off, it is as it was
					if (isDropped && now !== first)
						void keepOrder(bar, [...now]);
					setMoving(null);
				},
				onMove: ({ clientX, clientY }) => {
					const holder = button.closest('[data-tool-bar]');

					if (!holder) return;

					const lid = menu?.getBoundingClientRect();

					isOverMenu =
						lid !== undefined &&
						clientX >= lid.left - 2 &&
						clientX <= lid.right + 8 &&
						clientY >= lid.top - 8 &&
						clientY <= lid.bottom + 8;
					menu?.toggleAttribute('data-tool-over', isOverMenu);
					if (isOverMenu) return;

					const box = holder.getBoundingClientRect();
					const at = axis === 'x' ? clientX : clientY;
					const across = axis === 'x' ? clientY : clientX;
					const [from, to, near, far] =
						axis === 'x'
							? [box.left, box.right, box.top, box.bottom]
							: [box.top, box.bottom, box.left, box.right];

					// away from the bar it is going somewhere else, if anywhere
					if (across < near - 24 || across > far + 24) return;
					if (at < from - 24 || at > to + 24) return;

					// the place of the pointer among the others, by their middles
					const others = [
						...holder.querySelectorAll<HTMLElement>('[data-tool]'),
					].filter((other) => other.dataset.tool !== id);
					const place = others.filter((other) => {
						const side = other.getBoundingClientRect();
						const middle =
							axis === 'x'
								? side.left + side.width / 2
								: side.top + side.height / 2;

						return middle < at;
					}).length;
					// the ones that are not on show (in a menu) keep their places
					const shown = new Set(
						others.map((other) => other.dataset.tool),
					);
					const before = others[place - 1]?.dataset.tool;
					const next = moveTool(
						now,
						id,
						placeBeside(now, id, before, (other) =>
							shown.has(other),
						),
					);

					if (next === now) return;

					now = next;
					setMoving(next);
				},
			});
		},
	});

	return { handle, ordered };
};
