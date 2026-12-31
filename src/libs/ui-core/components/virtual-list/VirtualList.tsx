import {
	type FocusEvent,
	Fragment,
	type HTMLAttributes,
	type KeyboardEvent,
	type ReactNode,
	type Ref,
	useImperativeHandle,
	useRef,
	useState,
} from 'react';
import { cx } from '../../internal/cx.ts';
import { mergeRefs } from '../../internal/merge-refs.ts';
import { useVirtualRows } from './virtual-list.hook.ts';
import { rowByKey } from './virtual-list.model.ts';
import styles from './VirtualList.module.css';

/** The place in the list of the row something happened in; nothing out of the rows. */
const rowOf = (target: EventTarget) => {
	const row = target instanceof Element ? target.closest('[data-row]') : null;

	return row instanceof HTMLElement ? Number(row.dataset.row) : undefined;
};

/** Whether the arrows are of what has the keyboard: a field, not a button. */
const isTyped = (target: EventTarget) =>
	target instanceof Element && target.matches('input, select, textarea');

/**
 * A long list that draws only the rows in sight and a few around them: every row has
 * the same height, and the room of the rest is kept, so the scroll is the whole
 * list's. It scrolls by itself, or with the box or the page it is in. The row with
 * the keyboard stays in the page wherever the scroll goes, and `handle` goes to one
 * that is not drawn. Up to 100 rows they are all in the page.
 *
 * Each row is drawn by `renderRow`, which spreads on its element what it is given:
 * its place, for the list to find it and for a screen reader to tell it.
 *
 * @example
 * ```tsx
 * <VirtualList
 *   aria-label='Files'
 *   arrows
 *   items={files}
 *   itemKey={(file) => file.path}
 *   renderRow={(file, row) => (
 *     <li {...row}><button type='button'>{file.name}</button></li>
 *   )}
 * />
 * ```
 *
 * @returns virtual list
 */
export const VirtualList = <Item,>({
	arrows = false,
	as: List = 'ul',
	children,
	className,
	handle,
	itemKey,
	items,
	onArrow,
	onBlur,
	onFocus,
	onKeyDown,
	pinned = [],
	ref,
	renderRow,
	scrollStart,
	...props
}: VirtualListProps<Item>) => {
	const list = useRef<HTMLElement>(null);
	const [focused, setFocused] = useState<string | null>(null);
	const kept = [
		...pinned,
		// by its key: the list may change under the keyboard
		...(focused === null
			? []
			: [items.findIndex((item) => itemKey(item) === focused)]),
	];
	const { focus, page, pieces, reveal } = useVirtualRows(
		list,
		items.length,
		kept,
		scrollStart,
	);
	const Gap = List === 'div' ? 'div' : 'li';

	useImperativeHandle(handle, () => ({ focus, reveal }));

	const handleFocus = (event: FocusEvent<HTMLElement>) => {
		const item = items[rowOf(event.target) ?? -1];

		setFocused(item === undefined ? null : itemKey(item));
		onFocus?.(event);
	};

	const handleBlur = (event: FocusEvent<HTMLElement>) => {
		// the window that goes to the back takes no focus away: it comes back to it
		if (
			document.activeElement !== event.target &&
			!(
				event.relatedTarget instanceof Node &&
				event.currentTarget.contains(event.relatedTarget)
			)
		)
			setFocused(null);
		onBlur?.(event);
	};

	const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		onKeyDown?.(event);

		if (
			!arrows ||
			event.defaultPrevented ||
			event.altKey ||
			event.ctrlKey ||
			event.metaKey ||
			event.shiftKey ||
			isTyped(event.target)
		)
			return;

		const from = rowOf(event.target);
		const to =
			from === undefined
				? undefined
				: rowByKey(event.key, from, items.length, page);

		if (to === undefined) return;

		event.preventDefault();
		focus(to);
		if (to !== from) onArrow?.(items[to]!, to);
	};

	return (
		// the arrows move between the controls of its rows

		<List
			className={cx(styles.root, className)}
			{...(props as object)}
			onBlur={handleBlur}
			onFocus={handleFocus}
			onKeyDown={handleKeyDown}
			ref={mergeRefs(list, ref) as Ref<never>}
		>
			{pieces.map((piece) => {
				if (piece.gap !== undefined)
					return (
						<Gap
							aria-hidden
							className={styles.gap}
							data-gap=''
							key={`gap-${piece.from}`}
							role='presentation'
							style={{ blockSize: piece.gap }}
						/>
					);

				const item = items[piece.row]!;

				return (
					<Fragment key={`row-${itemKey(item)}`}>
						{renderRow(
							item,
							{
								'aria-posinset': piece.row + 1,
								'aria-setsize': items.length,
								'data-row': piece.row,
							},
							piece.row,
						)}
					</Fragment>
				);
			})}
			{children}
		</List>
	);
};

/** What a row spreads on its element: its place in the list. */
export interface VirtualRowProps {
	'aria-posinset': number;
	'aria-setsize': number;
	'data-row': number;
}

/** What can be asked of a list from outside of it. */
export interface VirtualListHandle {
	/** Gives the keyboard to a row, by its place: it is drawn and brought into sight. */
	focus: (index: number) => void;
	/** Brings a row into sight, drawn or not; one that already is does not move. */
	reveal: (index: number) => void;
}

export interface VirtualListProps<Item> extends Omit<
	HTMLAttributes<HTMLElement>,
	'children'
> {
	/** What the list has, in order: one row each. */
	items: readonly Item[];
	/** The arrows, Page Up, Page Down, Home and End go through the rows. Default: they do not. */
	arrows?: boolean;
	/** The element of the list. Default: `ul`. */
	as?: 'div' | 'ol' | 'ul';
	/** What goes after the last row: what asks for more, a note. */
	children?: ReactNode;
	/** Goes to a row from outside. */
	handle?: Ref<VirtualListHandle>;
	/** Rows that stay in the page wherever the scroll is: the one a Tab comes to. */
	pinned?: readonly number[];
	ref?: Ref<HTMLElement>;
	/** How far it is scrolled when it appears, in px, for a list that scrolls by itself. */
	scrollStart?: number;
	/** What tells an item from the others, now and when the list changes. */
	itemKey: (item: Item) => string;
	/** Draws a row: `row` is spread on its element. Every row has the same height. */
	renderRow: (item: Item, row: VirtualRowProps, index: number) => ReactNode;
	/** Told of the row a key went to. */
	onArrow?: (item: Item, index: number) => void;
}
