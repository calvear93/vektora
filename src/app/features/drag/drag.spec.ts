import { afterEach, describe, expect, test, vi } from 'vitest';
import { closeUp, nearestPlace, scrollStep } from './drag-place.model.ts';
import { pressToDrag } from './drag-press.ts';
import { slidesOf } from './slide.hook.ts';
import { leftOf } from './slide.hook.ts';

describe('the places of a list', () => {
	const lifted = { size: 50, start: 60 };

	test('what is after the lifted one closes up, what holds it shrinks', () => {
		expect(closeUp({ size: 50, start: 0 }, lifted, 60)).toStrictEqual({
			size: 50,
			start: 0,
		});
		expect(closeUp({ size: 50, start: 120 }, lifted, 60)).toStrictEqual({
			size: 50,
			start: 60,
		});
		expect(closeUp({ size: 170, start: 0 }, lifted, 60)).toStrictEqual({
			size: 110,
			start: 0,
		});
	});

	test('it goes to the nearest one, past the middle of what is next to it', () => {
		const anchors = [
			{ at: 0, place: 'first' },
			{ at: 100, place: 'second' },
			{ at: 140, place: 'third' },
		];

		expect(nearestPlace(anchors, -20)).toBe('first');
		expect(nearestPlace(anchors, 49)).toBe('first');
		expect(nearestPlace(anchors, 51)).toBe('second');
		expect(nearestPlace(anchors, 121)).toBe('third');
		expect(nearestPlace([], 10)).toBeUndefined();
	});

	test('near an end the list scrolls, faster the nearer', () => {
		expect(scrollStep(200, 0, 400)).toBe(0);
		expect(scrollStep(30, 0, 400)).toBe(-1);
		expect(scrollStep(-90, 0, 400)).toBe(-14);
		expect(scrollStep(400, 0, 400)).toBe(14);
	});
});

describe('how far each one slides', () => {
	const point = (x: number, y = 0) => ({ x, y });

	test('from where it was; the ones that stay do not', () => {
		const slides = slidesOf(
			new Map([
				['a', point(0)],
				['b', point(50)],
				['c', point(100)],
			]),
			new Map([
				['a', point(0)],
				['c', point(50)],
				['b', point(100)],
			]),
			() => undefined,
		);

		expect([...slides]).toStrictEqual([
			['c', point(50)],
			['b', point(-50)],
		]);
	});

	test('one inside another that slides is carried by it', () => {
		const slides = slidesOf(
			new Map([
				['group', point(0)],
				['tab', point(10)],
				['other', point(200)],
			]),
			new Map([
				['group', point(100)],
				['tab', point(110)],
				['new', point(160)],
				['other', point(0)],
			]),
			(id) => (id === 'other' ? undefined : 'group'),
		);

		expect([...slides]).toStrictEqual([
			['group', point(-100)],
			['other', point(200)],
		]);
	});
});

describe('a press', () => {
	const holder = document.createElement('div');
	const pointer = (type: string, clientX: number) =>
		globalThis.dispatchEvent(
			Object.assign(new Event(type, { cancelable: true }), {
				clientX,
				clientY: 0,
				pointerId: 1,
			}),
		);
	const press = () => {
		const handlers = { onEnd: vi.fn(), onMove: vi.fn(), onStart: vi.fn() };

		pressToDrag(
			{ button: 0, clientX: 0, clientY: 0, pointerId: 1 },
			holder,
			handlers,
		);

		return handlers;
	};

	afterEach(() => {
		pointer('pointercancel', 0);
	});

	test('is a drag once the pointer went far enough', () => {
		const { onEnd, onMove, onStart } = press();

		pointer('pointermove', 3);
		expect(onStart).not.toHaveBeenCalled();

		pointer('pointermove', 9);
		pointer('pointermove', 12);
		expect(onStart).toHaveBeenCalledTimes(1);
		expect(onMove).toHaveBeenCalledTimes(2);
		expect(document.documentElement).toHaveAttribute('data-dragging');

		pointer('pointerup', 12);
		expect(onEnd).toHaveBeenCalledExactlyOnceWith(true);
		expect(document.documentElement).not.toHaveAttribute('data-dragging');
	});

	test('that goes nowhere is a click, and tells nothing', () => {
		const { onEnd, onStart } = press();

		pointer('pointerup', 0);
		pointer('pointermove', 40);

		expect(onStart).not.toHaveBeenCalled();
		expect(onEnd).not.toHaveBeenCalled();
	});

	test('Escape calls it off and reaches nothing else', () => {
		const { onEnd, onMove } = press();
		const heard = vi.fn();
		const escape = new KeyboardEvent('keydown', {
			bubbles: true,
			cancelable: true,
			key: 'Escape',
		});

		document.body.addEventListener('keydown', heard);
		pointer('pointermove', 20);
		document.body.dispatchEvent(escape);
		pointer('pointermove', 60);

		expect(onEnd).toHaveBeenCalledExactlyOnceWith(false);
		expect(onMove).toHaveBeenCalledTimes(1);
		expect(heard).not.toHaveBeenCalled();
		document.body.removeEventListener('keydown', heard);
	});
});

describe('what left a list of tabs', () => {
	const before = new Map([
		['a', undefined],
		['group', undefined],
		['b', 'group'],
		['c', 'group'],
	]);
	const gone =
		(...ids: string[]) =>
		(id: string) =>
			ids.includes(id);

	test('a tab leaves on its own, and what only moved does not', () => {
		expect(
			leftOf(before, new Set(['a', 'group', 'b']), gone('c')),
		).toStrictEqual(['c']);
		expect(
			leftOf(before, new Set(['a', 'group', 'b']), gone()),
		).toStrictEqual([]);
	});

	test('a group whose tabs all closed leaves whole', () => {
		expect(
			leftOf(before, new Set(['a']), gone('group', 'b', 'c')),
		).toStrictEqual(['group']);
	});

	test('a group that is undone leaves its tabs', () => {
		expect(
			leftOf(before, new Set(['a', 'b', 'c']), gone('group')),
		).toStrictEqual([]);
	});
});
