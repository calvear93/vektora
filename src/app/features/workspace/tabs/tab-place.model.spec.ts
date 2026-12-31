import { describe, expect, test } from 'vitest';
import { type Span } from '../../drag/drag-place.model.ts';
import { type Tab, type TabSection } from '../tabs.model.ts';
import { groupAnchors, placeAt } from './tab-place.model.ts';

const tab = (id: string) => ({ id, panes: [] }) as unknown as Tab;
const group = (id: string, tabs: string[], collapsed = false): TabSection => ({
	group: { collapsed, color: 'blue', id, name: id },
	tabs: tabs.map((name) => tab(name)),
});
const loose = (id: string): TabSection => ({ tabs: [tab(id)] });

/** A bar where a tab takes 100, the name of a group 40, and nothing is between. */
const measure = (sections: TabSection[], liftedId: string) => {
	const spans = new Map<string, Span>();
	let at = 0;

	for (const section of sections) {
		const start = at;

		if (section.group) at += 40;
		for (const { id } of section.group?.collapsed ? [] : section.tabs) {
			spans.set(id, { size: 100, start: at });
			at += 100;
		}
		if (section.group)
			spans.set(section.group.id, { size: at - start, start });
	}

	return {
		gap: 0,
		lifted: spans.get(liftedId)!,
		spanOf: (id: string) => spans.get(id),
	};
};

/** The bar of `measure`, as a tab is dragged over it: its gap is where it is now. */
const over = (
	sections: TabSection[],
	own?: string,
	joins?: Parameters<typeof placeAt>[4],
) => {
	const spans = new Map<string, Span>();
	let end = 0;

	for (const { group, tabs } of sections) {
		const start = end;

		if (group) {
			spans.set(`chip:${group.id}`, { size: 40, start });
			end += 40;
		}
		for (const { id } of tabs) {
			if (group?.collapsed && id !== own) continue;
			spans.set(`tab:${id}`, { size: 100, start: end });
			end += 100;
		}
		if (group)
			spans.set(`section:${group.id}`, { size: end - start, start });
	}

	return (at: number) =>
		placeAt(
			sections,
			at,
			(id, part) => spans.get(`${part}:${id}`),
			own,
			joins,
		);
};

describe('where a dragged tab goes', () => {
	// a | [g: b c] | d — at 0, 100 (its tabs at 140 and 240), 340
	const sections = [loose('a'), group('g', ['b', 'c']), loose('d')];

	test('over its own place it stays', () => {
		expect(over(sections, 'a')(50)).toStrictEqual({});
		expect(over(sections, 'b')(190)).toStrictEqual({});
	});

	test('the ends of a loose tab put it beside it, and its middle holds', () => {
		const at = over(sections, 'd');

		expect(at(10)).toStrictEqual({ place: { index: 0 } });
		expect(at(90)).toStrictEqual({ place: { index: 1 } });
		expect(at(50)).toStrictEqual({ over: { id: 'a', kind: 'tab' } });
	});

	test('it goes in a group by its name, or by a half of one of its tabs', () => {
		const at = over(sections, 'd');

		expect(at(105)).toStrictEqual({ place: { index: 1 } });
		expect(at(125)).toStrictEqual({ place: { groupId: 'g', index: 1 } });
		expect(at(150)).toStrictEqual({ place: { groupId: 'g', index: 1 } });
		expect(at(230)).toStrictEqual({ place: { groupId: 'g', index: 2 } });
		expect(at(330)).toStrictEqual({ place: { groupId: 'g', index: 3 } });
	});

	test('past the ends of the bar it is the first, or the last', () => {
		expect(over(sections, 'b')(-200)).toStrictEqual({
			place: { index: 0 },
		});
		expect(over(sections, 'b')(900)).toStrictEqual({ place: { index: 3 } });
	});

	test('one that is not of this bar goes among all of them', () => {
		expect(over(sections)(420)).toStrictEqual({ place: { index: 4 } });
	});

	test('the name of a folded group holds it, and past it, it is out', () => {
		const at = over([group('g', ['b', 'c'], true), loose('d')], 'd');

		expect(at(2)).toStrictEqual({ place: { index: 0 } });
		expect(at(20)).toStrictEqual({ over: { id: 'g', kind: 'group' } });
		expect(at(38)).toStrictEqual({ place: { index: 2 } });
	});

	test('there is a place between two groups', () => {
		const at = over(
			[group('g', ['b']), group('h', ['c']), loose('d')],
			'd',
		);

		expect(at(145)).toStrictEqual({ place: { index: 1 } });
	});

	test('once it moved, the pointer does not send it back', () => {
		// d was taken past the end of a: it is after it now, and a did not move
		const moved = [loose('a'), loose('d'), group('g', ['b', 'c'])];

		expect(over(moved, 'd')(85)).toStrictEqual({ place: { index: 1 } });
		// a was taken past the middle of b: b is where a was
		const inside = [group('g', ['b', 'a', 'c']), loose('d')];

		expect(over(inside, 'a')(195)).toStrictEqual({});
	});

	test('no group is made with a file: it is of its tab', () => {
		const file = { tabs: [{ ...tab('f'), parentId: 'a' } as Tab] };

		expect(over([loose('a'), file, loose('d')], 'd')(150)).toStrictEqual(
			{},
		);
	});
});

describe('where a dragged group goes', () => {
	test('between the others, never inside one', () => {
		const sections = [
			loose('a'),
			group('g', ['b']),
			group('h', ['c', 'd']),
		];
		const anchors = groupAnchors(sections, 'g', measure(sections, 'g'));

		expect(anchors).toStrictEqual([
			{ at: 0, place: 0 },
			{ at: 100, place: 1 },
			{ at: 340, place: 2 },
		]);
	});
});

test('all over the group that is shown for it, it is held on the same tab', () => {
	const at = over([group('new', ['a', 'b']), loose('c')], 'b', {
		group: { id: 'new' },
		onto: 'a',
	});

	// its name, each half of the tab, and its own place in it: nothing comes and goes
	for (const point of [2, 30, 45, 135, 150, 239])
		expect(at(point)).toStrictEqual({ over: { id: 'a', kind: 'tab' } });
	expect(at(250)).toStrictEqual({ place: { index: 1 } });
});
