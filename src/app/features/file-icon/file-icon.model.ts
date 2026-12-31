import { EXTENSIONS, FOLDERS, NAMES } from './file-icon.table.ts';

/**
 * Turns a table around: from what an icon stands for, to the icon.
 *
 * @param table - each icon with the names it stands for
 *
 * @returns the icon of each name
 */
const byName = (table: Readonly<Record<string, string>>) =>
	new Map(
		Object.entries(table).flatMap(([icon, names]) =>
			names.split(' ').map((name) => [name, icon] as const),
		),
	);

const icons = {
	extensions: byName(EXTENSIONS),
	folders: byName(FOLDERS),
	names: byName(NAMES),
};

const nameOf = (path: string) =>
	(path.split(/[/\\]/u).findLast(Boolean) ?? '').toLowerCase();

/**
 * The drawing of a file, by its name: the ones a project always has, and then what it
 * ends in, the longest first, so `d.ts` is told before `ts`.
 *
 * @param path - the path or the name of the file
 *
 * @returns the name of its drawing; a plain sheet when nothing is known of it
 */
export const fileIconOf = (path: string) => {
	const name = nameOf(path);
	const known = icons.names.get(name);

	if (known) return known;
	if (name.startsWith('.env.')) return 'lock';
	if (name.startsWith('dockerfile.')) return 'docker';

	for (
		let dot = name.indexOf('.');
		dot !== -1;
		dot = name.indexOf('.', dot + 1)
	) {
		const icon = icons.extensions.get(name.slice(dot + 1));

		if (icon) return icon;
	}

	return 'document';
};

/**
 * The drawing of a folder, by its name.
 *
 * @param path - the path or the name of the folder
 * @param isOpen - whether what it holds is shown
 *
 * @returns the name of its drawing
 */
export const folderIconOf = (path: string, isOpen = false) =>
	icons.folders.get(nameOf(path)) ?? (isOpen ? 'folder-open' : 'folder');
