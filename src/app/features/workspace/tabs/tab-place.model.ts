import {
	type Anchor,
	closeUp,
	type Span,
} from '../../drag/drag-place.model.ts';
import { type TabPlace, type TabSection } from '../tabs.model.ts';

/*
 * The places a dragged tab or group can go to along the bar. A tab goes by what the
 * pointer is on; the places of a group are measured once, when the drag starts, as if
 * it were not there: what the bar does to make room for it does not move them.
 */

/** What was measured of the bar as the drag started. */
export interface BarMeasure {
	/** The room between two of its elements. */
	gap: number;
	/** The dragged one. */
	lifted: Span;
	/** The room a tab or a group takes, by its id. */
	spanOf: (id: string) => Span | undefined;
}

/** Where the parts of the bar are now, by the id of a tab or of a group. */
export type SpanOf = (
	id: string,
	part: 'chip' | 'section' | 'tab',
) => Span | undefined;

/** What the pointer is on, over the bar. */
export interface TabHit {
	/** A loose tab, to make a group with; or a folded group, to go in it. */
	over?: { id: string; kind: 'group' | 'tab' };
	/** Where the tab would go; nothing, it stays where it is. */
	place?: TabPlace;
}

/** How much of a tab, at each end of it, puts the dragged one beside it. */
const BESIDE = 0.3;

/** How much of the name of a group, at each end of it, is out of the group. */
const OUTSIDE = 0.25;

/**
 * Where a tab would go by where the pointer is along the bar, as the bar is drawn now.
 * The ends of a loose tab put it at that side, and its middle leaves all as it is: held
 * there, the two make a group. In a group each half of a tab is a side of it, and the
 * name of the group is the way in.
 *
 * What the bar does to make room never puts another tab under the pointer at a side
 * it would have to leave, so the places do not swap back and forth.
 *
 * @param sections - what the bar shows, in order
 * @param at - the pointer, along the bar
 * @param spanOf - where each part is
 * @param own - the dragged tab, when it is of this bar
 * @param joins - the group that is shown for it and the tab it is held on: it is held
 *   on it all over that group, which is wider than the tab was
 *
 * @returns where it would go, and what it is held on
 */
export const placeAt = (
	sections: readonly TabSection[],
	at: number,
	spanOf: SpanOf,
	own?: string,
	joins?: { group: { id: string }; onto: string },
): TabHit => {
	const shareOf = ({ size, start }: Span) => (at - start) / size;
	let index = 0;

	for (const { group, tabs } of sections) {
		const rest = tabs.filter(({ id }) => id !== own).length;
		const box = group
			? spanOf(group.id, 'section')
			: spanOf(tabs[0].id, 'tab');

		// one folded away under its tab is not drawn
		if (!box) {
			index += rest;
			continue;
		}
		// between two of them, out of both
		if (at < box.start) return { place: { index } };
		if (at >= box.start + box.size) {
			index += rest;
			continue;
		}
		if (group && group.id === joins?.group.id)
			return { over: { id: joins.onto, kind: 'tab' } };
		if (!group) {
			const [{ id, parentId }] = tabs;
			const share = shareOf(box);

			if (id === own) return {};
			if (share < BESIDE) return { place: { index } };
			if (share > 1 - BESIDE) return { place: { index: index + 1 } };

			// a file is of its tab: no group is made with it
			return parentId ? {} : { over: { id, kind: 'tab' } };
		}

		const chip = spanOf(group.id, 'chip') ?? box;
		const groupId = group.id;

		if (at < chip.start + chip.size) {
			const share = shareOf(chip);

			if (share < OUTSIDE) return { place: { index } };
			if (!group.collapsed) return { place: { groupId, index } };

			// the bar stays as it is while it is on it: were its gap to close, the
			// name would not be under the pointer any more
			return share > 1 - OUTSIDE
				? { place: { index: index + rest } }
				: { over: { id: groupId, kind: 'group' } };
		}

		let inside = index;

		for (const { id } of tabs) {
			const span = spanOf(id, 'tab');

			if (span && at < span.start + span.size) {
				if (id === own || at < span.start) return {};

				return {
					place: {
						groupId,
						index: shareOf(span) < 0.5 ? inside : inside + 1,
					},
				};
			}
			if (id !== own) inside += 1;
		}

		return group.collapsed
			? {}
			: { place: { groupId, index: index + rest } };
	}

	return { place: { index } };
};

/**
 * The places a group can go to: before and after each loose tab and each other group,
 * never inside one.
 *
 * @param sections - what the bar shows, in order
 * @param groupId - the dragged group
 * @param measure - what was measured of the bar
 *
 * @returns each place, as how many of the others are before it, and where it starts
 */
export const groupAnchors = (
	sections: readonly TabSection[],
	groupId: string,
	{ gap, lifted, spanOf }: BarMeasure,
): Array<Anchor<number>> => {
	const anchors: Array<Anchor<number>> = [];
	let end = 0;
	let index = 0;

	for (const { group, tabs } of sections) {
		if (group?.id === groupId) continue;

		const span = spanOf(group?.id ?? tabs[0].id);

		if (span) {
			const box = closeUp(span, lifted, lifted.size + gap);

			anchors.push({ at: box.start, place: index });
			end = box.start + box.size + gap;
		}
		index += 1;
	}
	anchors.push({ at: end, place: index });

	return anchors;
};
