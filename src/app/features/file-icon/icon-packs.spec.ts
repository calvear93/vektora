import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
	type IconPack,
	PACK_IDS,
	packIconOf,
	packSource,
	readPack,
} from './icon-packs.ts';

const packOf = (id: string) =>
	JSON.parse(
		readFileSync(`src/app/features/file-icon/packs/${id}.json`, 'utf8'),
	) as IconPack;

describe.each(PACK_IDS)('the pack %s', (id) => {
	const pack = packOf(id);
	const { icons } = pack;

	test('draws everything it names', () => {
		const named = [
			pack.file,
			pack.folder,
			pack.folderOpen,
			...[pack, pack.light].flatMap(({ extensions, folders, names }) =>
				[extensions, folders, names].flatMap((table) =>
					Object.values(table),
				),
			),
		];

		expect(named.filter((name) => !icons[name])).toStrictEqual([]);
	});

	test('has nothing in its drawings but drawings', () => {
		const wrong = Object.values(icons).filter(
			(icon) =>
				!icon.startsWith('<svg ') ||
				/<script|<foreignobject|\son\w+=|(?:href|src)="(?!#)/iu.test(
					icon,
				),
		);

		expect(wrong).toStrictEqual([]);
	});

	test('its licence goes with it', () => {
		expect(
			readFileSync(
				`src/app/features/file-icon/packs/${id}.LICENSE`,
				'utf8',
			),
		).toMatch(/mit/iu);
	});

	test('knows the files of every day, and a sheet for the rest', () => {
		const of = (path: string) => packIconOf(pack, { path });

		for (const path of [
			'a.ts',
			'a.tsx',
			'a.css',
			'a.json',
			'a.yaml',
			'a.sql',
			'a.java',
			'Dockerfile',
			'package.json',
			'README.md',
		])
			expect(of(path), path).not.toBe(pack.file);

		expect(of('a.nothing-known')).toBe(pack.file);
		// not the member every object has
		expect(of('constructor')).toBe(pack.file);
		expect(of('/repo/a.constructor')).toBe(pack.file);
	});

	test('a folder is drawn by its name, and told when it is open', () => {
		const of = (path: string, isOpen = false) =>
			packIconOf(pack, { isFolder: true, isOpen, path });

		expect(of('/repo/SRC')).not.toBe(pack.folder);
		expect(of('/repo/SRC', true)).not.toBe(of('/repo/SRC'));
		expect(of('/repo/billing')).toBe(pack.folder);
		expect(of('/repo/billing', true)).toBe(pack.folderOpen);
	});
});

describe('icon packs', () => {
	test('one is read once', async () => {
		const pack = await readPack('catppuccin');

		expect(pack?.icons.typescript).toContain('<svg');
		expect(readPack('catppuccin')).toBe(readPack('catppuccin'));
	});

	test('the light of catppuccin is of its light colours', () => {
		const pack = packOf('catppuccin');
		const [dark, light] = [false, true].map((isLight) =>
			decodeURIComponent(
				packSource('catppuccin', pack, 'typescript', isLight),
			),
		) as [string, string];

		expect(dark).toContain('#8aadf4');
		expect(light).toContain('#1e66f5');
		expect(light).not.toContain('#8aadf4');
	});

	test('a page that is light has the drawings made for it', () => {
		const pack = packOf('material');
		const [name, icon] = Object.entries(pack.light.names)[0]!;

		expect(packIconOf(pack, { isLight: true, path: name })).toBe(icon);
		expect(packIconOf(pack, { path: name })).not.toBe(icon);
	});
});
