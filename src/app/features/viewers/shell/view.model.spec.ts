import { describe, expect, test } from 'vitest';
import { fitView, MAX_SCALE, zoomView } from './view.model.ts';

describe('fitView', () => {
	test('centres a diagram smaller than its pane, as large as it is drawn', () => {
		expect(
			fitView({ height: 100, width: 200 }, { height: 300, width: 600 }),
		).toStrictEqual({ scale: 1, x: 200, y: 100 });
	});

	test('shrinks a diagram larger than its pane until all of it shows', () => {
		expect(
			fitView({ height: 400, width: 1000 }, { height: 400, width: 500 }),
		).toStrictEqual({ scale: 0.5, x: 0, y: 100 });
	});

	test('leaves the room it is asked for, and does not draw it larger than told', () => {
		expect(
			fitView(
				{ height: 100, width: 100 },
				{ height: 300, width: 300 },
				{ margin: 50, most: 4 },
			),
		).toStrictEqual({ scale: 2, x: 50, y: 50 });
	});

	test('leaves the diagram where it is while the pane has no size', () => {
		expect(
			fitView({ height: 400, width: 1000 }, { height: 0, width: 0 }),
		).toStrictEqual({ scale: 1, x: 0, y: 0 });
	});
});

describe('zoomView', () => {
	test('keeps still the point the zoom is made around', () => {
		const view = { scale: 1, x: 10, y: 20 };
		const around = { x: 110, y: 70 };
		const zoomed = zoomView(view, 2, around);

		// the point of the diagram under the pointer is the same one after the zoom
		expect((around.x - zoomed.x) / zoomed.scale).toBe(
			(around.x - view.x) / view.scale,
		);
		expect((around.y - zoomed.y) / zoomed.scale).toBe(
			(around.y - view.y) / view.scale,
		);
		expect(zoomed.scale).toBe(2);
	});

	test('does not go beyond the largest scale', () => {
		expect(
			zoomView({ scale: MAX_SCALE, x: 5, y: 5 }, 2, { x: 0, y: 0 }),
		).toStrictEqual({ scale: MAX_SCALE, x: 5, y: 5 });
	});
});
