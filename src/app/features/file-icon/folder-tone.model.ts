import { folderIconOf } from './file-icon.model.ts';

/** The colours a folder may be painted in; each is seen on a light and on a dark page. */
const TONES = {
	blue: '#4c93e0',
	gray: '#8790a0',
	green: '#4aa35f',
	orange: '#d5843a',
	pink: '#d86fa4',
	purple: '#a077e0',
	red: '#d9666a',
	teal: '#34a194',
	yellow: '#c29325',
} as const;

type Tone = keyof typeof TONES;

/** The ones whose drawing does not say its colour in its name. */
const BY_CONTENT: Readonly<Record<string, Tone>> = {
	'folder-app': 'blue',
	'folder-assets': 'yellow',
	'folder-build': 'gray',
	'folder-components': 'orange',
	'folder-config': 'gray',
	'folder-constants': 'yellow',
	'folder-context': 'purple',
	'folder-core': 'red',
	'folder-database': 'teal',
	'folder-docker': 'blue',
	'folder-documents': 'teal',
	'folder-fonts': 'pink',
	'folder-github': 'gray',
	'folder-gitlab': 'orange',
	'folder-helpers': 'green',
	'folder-hooks': 'purple',
	'folder-images': 'pink',
	'folder-interceptors': 'red',
	'folder-interfaces': 'teal',
	'folder-java': 'red',
	'folder-js': 'yellow',
	'folder-layout': 'pink',
	'folder-lock': 'yellow',
	'folder-middleware': 'purple',
	'folder-models': 'teal',
	'folder-modules': 'purple',
	'folder-node-modules': 'green',
	'folder-objectscript': 'purple',
	'folder-pipes': 'teal',
	'folder-providers': 'red',
	'folder-react': 'blue',
};

/** The colour of a folder that has none of its own. */
export const PLAIN_FOLDER = TONES.blue;

/**
 * The colour of a folder, by what it usually holds.
 *
 * @param path - the path or the name of the folder
 *
 * @returns the colour
 */
export const folderToneOf = (path: string) => {
	const icon = folderIconOf(path);
	const said = icon.split('-')[1] ?? '';
	const tone =
		BY_CONTENT[icon] ??
		(Object.hasOwn(TONES, said) ? (said as Tone) : 'blue');

	return TONES[tone];
};
