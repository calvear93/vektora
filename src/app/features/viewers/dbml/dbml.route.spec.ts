import { describe, expect, test } from 'vitest';
import { type Point } from '../shell/view.model.ts';
import { roundedPath, type RouteBox, router } from './dbml.route.ts';

const box = (x: number, y: number, width = 100, height = 100): RouteBox => ({
	height,
	width,
	x,
	y,
});

const stretches = (points: readonly Point[]) =>
	points.slice(1).map((point, index) => [points[index]!, point] as const);

const crosses = (points: readonly Point[], { height, width, x, y }: RouteBox) =>
	stretches(points).some(
		([a, b]) =>
			Math.max(a.x, b.x) > x &&
			Math.min(a.x, b.x) < x + width &&
			Math.max(a.y, b.y) > y &&
			Math.min(a.y, b.y) < y + height,
	);

describe('router', () => {
	test('goes straight down between two boxes that face each other', () => {
		const boxes = [box(0, 0), box(300, 200)];
		const points = router(boxes)(
			{ side: 1, x: 100, y: 50 },
			{ side: -1, x: 300, y: 250 },
			'b',
		);

		expect(points).toMatchObject([
			{ x: 100, y: 50 },
			{ x: 200, y: 50 },
			{ x: 200, y: 250 },
			{ x: 300, y: 250 },
		]);
	});

	test('goes around the box between them', () => {
		const middle = box(200, 0, 100, 300);
		const boxes = [box(0, 0), middle, box(400, 0)];
		const points = router(boxes)(
			{ side: 1, x: 100, y: 50 },
			{ side: -1, x: 400, y: 50 },
			'c',
		);

		for (const one of boxes) expect(crosses(points, one)).toBe(false);

		// each stretch is straight
		for (const [a, b] of stretches(points))
			expect(a.x === b.x || a.y === b.y).toBe(true);
	});

	test('runs beside another line, and together with one to the same place', () => {
		const boxes = [box(0, 0), box(300, 200)];
		const route = router(boxes);
		const way = (from: number, to: number, key: string) =>
			route(
				{ side: 1, x: 100, y: from },
				{ side: -1, x: 300, y: to },
				key,
			)[1]!.x;
		const first = way(20, 220, 'id');

		expect(way(40, 220, 'id')).toBe(first);
		expect(Math.abs(way(60, 260, 'other') - first)).toBeGreaterThanOrEqual(
			8,
		);
	});

	test('two ends of the same side turn past the furthest box', () => {
		const boxes = [box(0, 0), box(0, 200, 180)];
		const points = router(boxes)(
			{ side: 1, x: 100, y: 50 },
			{ side: 1, x: 180, y: 250 },
			'b',
		);

		expect(points[1]!.x).toBeGreaterThan(180);
		for (const one of boxes) expect(crosses(points, one)).toBe(false);
	});

	test('a box over another leaves no way, and there is a line all the same', () => {
		const points = router([box(0, 0), box(110, 0, 800, 900), box(120, 20)])(
			{ side: 1, x: 100, y: 50 },
			{ side: -1, x: 120, y: 60 },
			'b',
		);

		expect(points.at(0)).toMatchObject({ x: 100, y: 50 });
		expect(points.at(-1)).toMatchObject({ x: 120, y: 60 });
	});
});

test('roundedPath rounds the corners and forgets what is in line', () => {
	expect(
		roundedPath([
			{ x: 0, y: 0 },
			{ x: 20, y: 0 },
			{ x: 40, y: 0 },
			{ x: 40, y: 50 },
		]),
	).toBe('M 0 0 L 32 0 Q 40 0 40 8 L 40 50');
});
