import { describe, expect, test } from 'vitest';
import {
	BAR_WIDTH,
	clampWidth,
	DEFAULT_BARS,
	DEFAULT_LAYOUT,
	FORMER_LAYOUT,
	halvesOf,
	moveView,
	placeInBar,
	readBars,
	readLayout,
	renameInBars,
	showInBar,
	sideOf,
} from './layout.model.ts';

describe('the layout of the side bars', () => {
	test('what the settings do not say is the usual layout', () => {
		expect(readLayout(undefined)).toStrictEqual(DEFAULT_LAYOUT);
		expect(readLayout('nonsense')).toStrictEqual(DEFAULT_LAYOUT);
	});

	test('each view is kept once, and unknown ones are dropped', () => {
		expect(
			readLayout({
				left: ['git', 'git', 'minimap'],
				right: ['git', 'files', 'agents', 'tabs'],
			}),
		).toStrictEqual({
			bottom: [],
			left: ['git', 'http', 'data'],
			right: ['files', 'agents'],
		});
	});

	test('the tabs are not a view of a bar any more: a layout kept from before is read without them', () => {
		expect(
			readLayout({ left: ['tabs', 'files'], right: ['agents', 'git'] }),
		).toStrictEqual({
			bottom: [],
			left: ['files', 'http', 'data'],
			right: ['agents', 'git'],
		});
		expect(
			readBars({ left: { open: true, view: 'tabs', width: 300 } }).left,
		).toMatchObject({ open: true, width: 300 });
	});

	test('a view can live at the bottom', () => {
		expect(readLayout({ bottom: ['git'] })).toStrictEqual({
			bottom: ['git'],
			left: ['files', 'http', 'data'],
			right: ['agents'],
		});
	});

	test('a view the settings do not name goes where it usually is', () => {
		expect(readLayout({ left: ['agents'], right: [] })).toStrictEqual({
			bottom: [],
			left: ['agents', 'files', 'git', 'http', 'data'],
			right: [],
		});
	});

	test('a view moves to the other bar, at the end or at a place', () => {
		const moved = moveView(FORMER_LAYOUT, 'git', 'left');

		expect(moved).toStrictEqual({
			bottom: [],
			left: ['files', 'http', 'data', 'git'],
			right: ['agents'],
		});
		expect(sideOf(moved, 'git')).toBe('left');
		expect(moveView(moved, 'git', 'right', 0).right).toStrictEqual([
			'git',
			'agents',
		]);
		// within its own bar, it changes place
		expect(moveView(moved, 'git', 'left', 0).left).toStrictEqual([
			'git',
			'files',
			'http',
			'data',
		]);
	});
});

describe('a bar as the person left it', () => {
	const state = { open: true, width: 300 };

	test('shows what was chosen, while it still has it', () => {
		const chosen = { ...state, view: 'git' };

		expect(halvesOf(['agents', 'git'], chosen)).toStrictEqual([
			{ items: ['agents', 'git'], shown: 'git' },
		]);
		expect(halvesOf(['agents'], chosen)[0].shown).toBe('agents');
		expect(halvesOf([], chosen)).toStrictEqual([]);
	});

	test('takes something at a place of a half', () => {
		const halves = halvesOf(['files', 'git'], state);
		const placed = placeInBar(state, halves, 'tab-1', 0, 1);

		expect(halvesOf(['files', 'git', 'tab-1'], placed)).toStrictEqual([
			{ items: ['files', 'tab-1', 'git'], shown: 'tab-1' },
		]);
	});

	test('shows two things at once, before or after what it had', () => {
		const items = ['files', 'git', 'tab-1'];
		const halves = halvesOf(['files', 'git'], state);

		expect(
			halvesOf(items, placeInBar(state, halves, 'tab-1', 'start')),
		).toStrictEqual([
			{ items: ['tab-1'], shown: 'tab-1' },
			{ items: ['files', 'git'], shown: 'files' },
		]);
		expect(
			halvesOf(items, placeInBar(state, halves, 'git', 'end')),
		).toStrictEqual([
			{ items: ['files', 'tab-1'], shown: 'files' },
			{ items: ['git'], shown: 'git' },
		]);
	});

	test('is whole again once a half has nothing', () => {
		const parted = placeInBar(
			state,
			halvesOf(['files', 'git'], state),
			'git',
			'end',
		);

		expect(halvesOf(['git'], parted)).toStrictEqual([
			{ items: ['git'], shown: 'git' },
		]);
		// the only thing of a half, taken to the other one
		expect(
			halvesOf(
				['files', 'git'],
				placeInBar(
					parted,
					halvesOf(['files', 'git'], parted),
					'git',
					0,
				),
			),
		).toStrictEqual([{ items: ['files', 'git'], shown: 'git' }]);
		// and the other way round: the half it leaves is the first
		expect(
			halvesOf(
				['files', 'git'],
				placeInBar(
					parted,
					halvesOf(['files', 'git'], parted),
					'files',
					1,
					0,
				),
			),
		).toStrictEqual([{ items: ['files', 'git'], shown: 'files' }]);
	});

	test('shows a thing in the half it is in', () => {
		const parted = {
			...state,
			beside: { items: ['git', 'http'] },
			view: 'files',
		};
		const items = ['files', 'git', 'http'];

		expect(
			halvesOf(items, showInBar(parted, 'http')).map(
				({ shown }) => shown,
			),
		).toStrictEqual(['files', 'http']);
	});

	test('its size stays within what a bar can be', () => {
		expect(clampWidth(10)).toBe(BAR_WIDTH.min);
		expect(clampWidth(5000)).toBe(BAR_WIDTH.max);
		expect(clampWidth(312.6)).toBe(313);
		expect(clampWidth(130, 'bottom')).toBe(130);
	});

	test('what the browser kept is mended', () => {
		expect(readBars(null)).toStrictEqual({
			bottom: { ...DEFAULT_BARS.bottom, view: undefined },
			left: { ...DEFAULT_BARS.left, view: undefined },
			right: { ...DEFAULT_BARS.right, view: undefined },
		});
		expect(
			readBars({
				left: { beside: 4, open: false, order: [1, 'git'], width: 9 },
			}).left,
		).toStrictEqual({
			open: false,
			order: ['git'],
			view: undefined,
			width: BAR_WIDTH.min,
		});
	});

	test('its tabs are followed to the ids they have in the next run', () => {
		const bars = readBars({
			bottom: { beside: { items: ['b'], view: 'b' }, view: 'a' },
		});
		const { bottom } = renameInBars(
			bars,
			new Map([
				['a', 'a2'],
				['b', 'b2'],
			]),
		);

		expect(bottom.view).toBe('a2');
		expect(bottom.beside).toStrictEqual({ items: ['b2'], view: 'b2' });
	});
});
