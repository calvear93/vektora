/** The packs of drawings besides the one of the app. */
export const PACK_IDS = ['material', 'catppuccin', 'vscode'] as const;

export type PackId = (typeof PACK_IDS)[number];

/** Which drawing each name has. */
interface PackTable {
	extensions: Record<string, string>;
	folders: Record<string, string>;
	names: Record<string, string>;
}

/** A pack, as `scripts/icon-packs.mjs` writes it. */
export interface IconPack extends PackTable {
	file: string;
	folder: string;
	folderOpen: string;
	/** Each drawing, as an SVG, by its name. */
	icons: Record<string, string>;
	/** What has another drawing on a light page. */
	light: PackTable;
}

/** The dark colours of Catppuccin and the ones it has for the light. */
const LATTE: Readonly<Record<string, string>> = {
	'#6e738d': '#7c7f93',
	'#7dc4e4': '#209fb5',
	'#8aadf4': '#1e66f5',
	'#8bd5ca': '#179299',
	'#91d7e3': '#04a5e5',
	'#939ab7': '#7c7f93',
	'#a6da95': '#40a02b',
	'#b7bdf8': '#7287fd',
	'#c6a0f6': '#8839ef',
	'#cad3f5': '#4c4f69',
	'#ed8796': '#d20f39',
	'#ee99a0': '#e64553',
	'#eed49f': '#df8e1d',
	'#f0c6c6': '#dd7878',
	'#f4dbd6': '#dc8a78',
	'#f5a97f': '#fe640b',
	'#f5bde6': '#ea76cb',
};

// each is some hundred kilobytes: it is read when it is chosen
const files = import.meta.glob<{ default: IconPack }>('./packs/*.json');
const read = new Map<PackId, Promise<IconPack | undefined>>();

/**
 * Reads a pack, once.
 *
 * @param id - which one
 *
 * @returns the pack; nothing when it cannot be read
 */
export const readPack = (id: PackId) => {
	const known = read.get(id);

	if (known) return known;

	const pack = Promise.resolve(files[`./packs/${id}.json`]?.()).then(
		(file) => file?.default,
		() => {
			// asked for again, it is tried again
			read.delete(id);

			return undefined;
		},
	);

	read.set(id, pack);

	return pack;
};

export const isPackId = (value: unknown): value is PackId =>
	PACK_IDS.includes(value as PackId);

const own = (table: Record<string, string>, name: string) =>
	Object.hasOwn(table, name) ? table[name] : undefined;

const nameOf = (path: string) =>
	(path.split(/[/\\]/u).findLast(Boolean) ?? '').toLowerCase();

const fileIn = ({ extensions, names }: PackTable, name: string) => {
	const known = own(names, name);

	if (known) return known;

	// what it ends in, the longest first: `d.ts` before `ts`
	for (
		let dot = name.indexOf('.');
		dot !== -1;
		dot = name.indexOf('.', dot + 1)
	) {
		const icon = own(extensions, name.slice(dot + 1));

		if (icon) return icon;
	}

	return undefined;
};

export interface PackAsk {
	path: string;
	isFolder?: boolean;
	/** Whether the page is light. */
	isLight?: boolean;
	/** Whether the folder is open. */
	isOpen?: boolean;
}

/**
 * The drawing a pack has for a file or a folder.
 *
 * @param pack - the pack
 * @param ask - what is drawn, and on which page
 *
 * @returns the name of the drawing
 */
export const packIconOf = (
	pack: IconPack,
	{ isFolder = false, isLight = false, isOpen = false, path }: PackAsk,
) => {
	const name = nameOf(path);

	if (!isFolder)
		return (
			(isLight ? fileIn(pack.light, name) : undefined) ??
			fileIn(pack, name) ??
			pack.file
		);

	const icon =
		(isLight ? own(pack.light.folders, name) : undefined) ??
		own(pack.folders, name);

	if (!icon) return isOpen ? pack.folderOpen : pack.folder;

	const opened = [`${icon}-open`, `${icon}-opened`].find((one) =>
		Object.hasOwn(pack.icons, one),
	);

	return isOpen && opened ? opened : icon;
};

const sources = new Map<string, string>();

/**
 * A drawing of a pack as the source of an image.
 *
 * @param id - the pack it is of
 * @param pack - the pack
 * @param icon - the name of the drawing
 * @param isLight - whether the page is light
 *
 * @returns the source
 */
export const packSource = (
	id: PackId,
	pack: IconPack,
	icon: string,
	isLight: boolean,
) => {
	const isLatte = isLight && id === 'catppuccin';
	const key = `${id}:${icon}:${isLatte ? 'light' : ''}`;
	const known = sources.get(key);

	if (known) return known;

	const drawing = pack.icons[icon] ?? '';
	const source = `data:image/svg+xml,${encodeURIComponent(
		isLatte
			? drawing.replaceAll(
					/#[\da-f]{6}/giu,
					(color) => LATTE[color.toLowerCase()] ?? color,
				)
			: drawing,
	)}`;

	sources.set(key, source);

	return source;
};
