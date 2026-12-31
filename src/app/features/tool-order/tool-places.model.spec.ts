import { describe, expect, test } from 'vitest';
import {
	menuOf,
	placesOf,
	takeTool,
	type ToolSet,
} from './tool-places.model.ts';

const set: ToolSet = {
	bar: 'files',
	ids: ['new', 'refresh', 'pin', 'hidden'],
	inMenu: ['hidden'],
};

describe('where the buttons of a bar are', () => {
	test('is as the app has them until the person says', () => {
		expect(placesOf(set, {})).toStrictEqual({
			bar: ['new', 'refresh', 'pin'],
			menu: ['hidden'],
		});
	});

	test('follows what is kept, whatever is gone from it', () => {
		expect(
			placesOf(set, {
				files: ['hidden', 'gone', 'new'],
				[menuOf('files')]: ['pin', 'gone', 'refresh', 'pin'],
			}),
		).toStrictEqual({ bar: ['hidden', 'new'], menu: ['pin', 'refresh'] });
	});

	test('a menu that was emptied stays empty', () => {
		expect(placesOf(set, { [menuOf('files')]: [] }).menu).toStrictEqual([]);
	});

	test('one goes to the other place, or along its own', () => {
		const places = placesOf(set, {});

		expect(takeTool(places, 'refresh', 'menu', 0)).toStrictEqual({
			bar: ['new', 'pin'],
			menu: ['refresh', 'hidden'],
		});
		expect(takeTool(places, 'new', 'menu')).toStrictEqual({
			bar: ['refresh', 'pin'],
			menu: ['hidden', 'new'],
		});
		expect(takeTool(places, 'new', 'bar', 1).bar).toStrictEqual([
			'refresh',
			'new',
			'pin',
		]);
		expect(takeTool(places, 'new', 'bar', 0)).toBe(places);
	});
});
