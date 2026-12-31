import { describe, expect, test } from 'vitest';
import {
	folderKey,
	forgetLook,
	keepLook,
	lookOfFolder,
	ownLook,
} from './folder-look.model.ts';

const look = (path: string, name: string, more = {}) => ({
	color: '',
	icon: '',
	name,
	path,
	...more,
});

describe('the look of a folder', () => {
	const looks = [
		look(String.raw`D:\Work`, 'Work', { color: 'green' }),
		look('D:\\Work\\api\\', 'Api', { icon: 'letters:Ap' }),
	];

	// tests
	test('it is found however its path is written', () => {
		expect(ownLook(looks, 'd:/work/API')?.name).toBe('Api');
		expect(folderKey('/home/Me/')).toBe('/home/Me');
		expect(folderKey('/')).toBe('/');
	});

	test('a folder inside takes the one of the nearest over it', () => {
		expect(lookOfFolder(looks, String.raw`D:\Work\api\src`)).toStrictEqual({
			icon: 'letters:Ap',
			name: 'Api',
		});
		expect(lookOfFolder(looks, String.raw`D:\Work\web`)).toStrictEqual({
			color: 'green',
			name: 'Work',
		});
	});

	test('one that only starts alike is another folder', () => {
		expect(lookOfFolder(looks, String.raw`D:\Workshop`)).toStrictEqual({});
		expect(lookOfFolder(looks, undefined)).toStrictEqual({});
	});

	test('its avatar is said only when it was', () => {
		expect(
			lookOfFolder([look('/a', '', { avatar: 'fox' })], '/a/b'),
		).toStrictEqual({ avatar: 'fox' });
		expect(
			lookOfFolder([look('/a', '', { avatar: '' })], '/a'),
		).toStrictEqual({});
	});

	test('a colour that is not one is not taken', () => {
		expect(
			lookOfFolder([look('/a', '', { color: 'url(x)' })], '/a'),
		).toStrictEqual({});
	});

	test('kept again it takes the place of the one before, and it is forgotten alone', () => {
		const next = keepLook(looks, look('d:/work', 'Mine'));

		expect(next.map(({ name }) => name)).toStrictEqual(['Api', 'Mine']);
		expect(forgetLook(next, 'D:\\WORK\\')).toHaveLength(1);
	});
});
