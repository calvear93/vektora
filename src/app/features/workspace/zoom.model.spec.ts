import { describe, expect, test } from 'vitest';
import {
	clampContentZoom,
	contentScale,
	stepContentZoom,
	wheelZoom,
	zoomedSize,
	zoomedTerminal,
} from './zoom.model.ts';

describe('the zoom of the content', () => {
	test('stays within its limits, on a tenth', () => {
		expect(clampContentZoom(1.26)).toBe(1.3);
		expect(clampContentZoom(9)).toBe(3);
		expect(clampContentZoom(0.1)).toBe(0.5);
		expect(clampContentZoom(Number.NaN)).toBe(1);
	});

	test('goes a step at a time, and no further than its limits', () => {
		expect(stepContentZoom(1, 1)).toBe(1.1);
		expect(stepContentZoom(1.1, -1)).toBe(1);
		expect(stepContentZoom(3, 1)).toBe(3);
		expect(stepContentZoom(0.5, -1)).toBe(0.5);
	});

	test('gives a terminal whole pixels', () => {
		expect(zoomedSize(14, 1)).toBe(15);
		expect(zoomedSize(14, 1.1)).toBe(17);
		expect(zoomedSize(13, 0.5)).toBe(7);
		expect(zoomedSize(8, 0.5)).toBe(6);
	});

	test('is drawn a tenth larger than it is told', () => {
		expect(contentScale(1)).toBe(1.1);
		expect(contentScale(1.2)).toBe(1.32);
		expect(contentScale(Number.NaN)).toBe(1.1);
	});

	test('draws the terminals at the size the zoom gives, and leaves the rest', () => {
		const terminal = { fontFamily: 'Cascadia Code', fontSize: 14 };

		expect(
			zoomedTerminal({ terminal, window: { contentZoom: 1.5 } }),
		).toStrictEqual({ fontFamily: 'Cascadia Code', fontSize: 23 });
		expect(zoomedTerminal({ terminal, window: {} })).toStrictEqual({
			...terminal,
			fontSize: 15,
		});
	});

	test('follows the wheel only while Ctrl or ⌘ is held', () => {
		expect(wheelZoom({ ctrlKey: true, deltaY: -100, metaKey: false })).toBe(
			1,
		);
		expect(wheelZoom({ ctrlKey: false, deltaY: 100, metaKey: true })).toBe(
			-1,
		);
		expect(
			wheelZoom({ ctrlKey: false, deltaY: 100, metaKey: false }),
		).toBeUndefined();
		expect(
			wheelZoom({ ctrlKey: true, deltaY: 0, metaKey: false }),
		).toBeUndefined();
	});
});
