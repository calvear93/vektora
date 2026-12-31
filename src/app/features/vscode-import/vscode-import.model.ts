import { type Config, type EditorProfile } from '../../ipc/ipc.model.ts';
import { fontNames, withPrimaryFont } from '../settings/fonts.model.ts';
import { type AppTheme } from '../themes/theme.model.ts';
import { measureOf } from '../viewers/code/editor-look.ts';
import { clampZoom } from '../workspace/zoom.model.ts';

/*
 * What a person set in VS Code, as the settings of this app say it. Only what is another
 * thing here is offered, each on its own, so nothing changes without being seen.
 */

type Value = boolean | number | string;
type Section = 'editor' | 'terminal' | 'window';

/** A setting that could be taken. */
export interface ImportRow {
	/** Its place in the settings of the app: `editor.fontSize`; `theme` for the theme. */
	id: string;
	/** Where it is listed. */
	group: 'editor' | 'files' | 'look' | 'terminal';
	/** Whether it is marked to be taken: not what the person already chose here. */
	isSuggested: boolean;
	/** What the app has now, and what it would have. */
	now: Value;
	next: Value;
	/** The theme it is, for that row. */
	theme?: AppTheme;
}

const between = (value: number, min: number, max: number) =>
	Math.min(max, Math.max(min, value));

const number = (value: unknown) =>
	typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const flag = (value: unknown) =>
	typeof value === 'boolean' ? value : undefined;

const oneOf =
	<T>(options: Readonly<Record<string, T>>) =>
	(value: unknown): T | undefined =>
		typeof value === 'string' && Object.hasOwn(options, value)
			? options[value]
			: undefined;

const cursorStyle = oneOf({
	block: 'block',
	'block-outline': 'block',
	line: 'bar',
	'line-thin': 'bar',
	underline: 'underline',
	'underline-thin': 'underline',
});

const fonts = (value: unknown) => {
	const [first] = typeof value === 'string' ? fontNames(value) : [];

	return first ? withPrimaryFont(value as string, first) : undefined;
};

/** Ligatures are on or off, or the features of the font are named: `'calt', 'ss01' off`. */
const ligatures = (value: unknown) =>
	typeof value === 'string'
		? /["'](?:calt|liga)["'](?!\s*(?:0|off))/u.test(value)
		: flag(value);

const weight = (value: unknown) => {
	if (value === 'normal') return 400;
	if (value === 'bold') return 700;

	const said = Number(value);

	return said >= 1 && said <= 1000
		? between(Math.round(said / 100) * 100, 100, 900)
		: undefined;
};

type Taken = [
	section: Section,
	key: string,
	group: ImportRow['group'],
	value: Value | undefined,
];

/** What a profile says, in the words of the settings of the app. */
const translated = (values: EditorProfile['values']): Taken[] => {
	const editorNumber = (
		key: Parameters<typeof measureOf>[0],
		name: string,
	) => {
		const said = number(values[name]);

		return said === undefined ? undefined : measureOf(key, said);
	};
	const terminal = (name: string) => values[`terminal.integrated.${name}`];
	const terminalNumber = (name: string, min: number, max: number) => {
		const said = number(terminal(name));

		return said === undefined ? undefined : between(said, min, max);
	};
	const terminalWeight = (name: string) => {
		const said = terminal(name);

		return said === 'normal' || said === 'bold'
			? said
			: weight(said)?.toString();
	};
	// under 8 it is times the size of the letters; from there on, pixels; 0, as VS Code
	// would have it, which says nothing for here
	const height = number(values['editor.lineHeight']);
	const size = number(values['editor.fontSize']) ?? 14;
	const zoom = number(values['window.zoomLevel']);
	const highlight = values['editor.renderLineHighlight'];
	const nesting = flag(values['explorer.fileNesting.enabled']);

	return [
		['editor', 'fontFamily', 'editor', fonts(values['editor.fontFamily'])],
		[
			'editor',
			'fontSize',
			'editor',
			editorNumber('fontSize', 'editor.fontSize'),
		],
		[
			'editor',
			'lineHeight',
			'editor',
			height
				? measureOf(
						'lineHeight',
						height < 8
							? height
							: Math.round((height / size) * 100) / 100,
					)
				: undefined,
		],
		[
			'editor',
			'letterSpacing',
			'editor',
			editorNumber('letterSpacing', 'editor.letterSpacing'),
		],
		['editor', 'fontWeight', 'editor', weight(values['editor.fontWeight'])],
		[
			'editor',
			'fontLigatures',
			'editor',
			ligatures(values['editor.fontLigatures']),
		],
		[
			'editor',
			'cursorStyle',
			'editor',
			cursorStyle(values['editor.cursorStyle']),
		],
		[
			'editor',
			'cursorWidth',
			'editor',
			editorNumber('cursorWidth', 'editor.cursorWidth'),
		],
		[
			'editor',
			'cursorBlink',
			'editor',
			oneOf({
				blink: 'blink',
				expand: 'smooth',
				phase: 'smooth',
				smooth: 'smooth',
				solid: 'solid',
			})(values['editor.cursorBlinking']),
		],
		[
			'editor',
			'activeLine',
			'editor',
			typeof highlight === 'string'
				? highlight === 'line' || highlight === 'all'
				: undefined,
		],
		[
			'editor',
			'paddingTop',
			'editor',
			editorNumber('paddingTop', 'editor.padding.top'),
		],
		[
			'editor',
			'wrap',
			'editor',
			oneOf({
				bounded: true,
				off: false,
				on: true,
				wordWrapColumn: true,
			})(values['editor.wordWrap']),
		],
		[
			'editor',
			'wrapIndent',
			'editor',
			oneOf({
				deepIndent: 'same',
				indent: 'same',
				none: 'none',
				same: 'same',
			})(values['editor.wrappingIndent']),
		],
		[
			'editor',
			'lineNumbers',
			'editor',
			oneOf({ interval: true, off: false, on: true, relative: true })(
				values['editor.lineNumbers'],
			),
		],
		[
			'editor',
			'tabSize',
			'editor',
			oneOf({ 2: 2, 4: 4, 8: 8 })(String(values['editor.tabSize'])),
		],
		[
			'editor',
			'rainbowBrackets',
			'editor',
			flag(values['editor.bracketPairColorization.enabled']),
		],
		[
			'editor',
			'indentGuides',
			'editor',
			flag(values['editor.guides.indentation']),
		],
		[
			'editor',
			'trimTrailingWhitespace',
			'files',
			flag(values['files.trimTrailingWhitespace']),
		],
		[
			'editor',
			'trimFinalNewlines',
			'files',
			flag(values['files.trimFinalNewlines']),
		],
		[
			'editor',
			'insertFinalNewline',
			'files',
			flag(values['files.insertFinalNewline']),
		],
		[
			'editor',
			'nesting',
			'files',
			nesting === undefined ? undefined : nesting ? 'on' : 'off',
		],
		['terminal', 'fontFamily', 'terminal', fonts(terminal('fontFamily'))],
		['terminal', 'fontSize', 'terminal', terminalNumber('fontSize', 8, 32)],
		[
			'terminal',
			'lineHeight',
			'terminal',
			terminalNumber('lineHeight', 1, 2),
		],
		[
			'terminal',
			'letterSpacing',
			'terminal',
			terminalNumber('letterSpacing', -2, 8),
		],
		['terminal', 'fontWeight', 'terminal', terminalWeight('fontWeight')],
		[
			'terminal',
			'fontWeightBold',
			'terminal',
			terminalWeight('fontWeightBold'),
		],
		[
			'terminal',
			'fontLigatures',
			'terminal',
			flag(terminal('fontLigatures.enabled')),
		],
		[
			'terminal',
			'cursorStyle',
			'terminal',
			cursorStyle(terminal('cursorStyle')),
		],
		[
			'terminal',
			'cursorBlink',
			'terminal',
			flag(terminal('cursorBlinking')),
		],
		[
			'terminal',
			'scrollback',
			'terminal',
			terminalNumber('scrollback', 0, 100_000),
		],
		[
			'terminal',
			'copyOnSelect',
			'terminal',
			flag(terminal('copyOnSelection')),
		],
		[
			'terminal',
			'scrollSpeed',
			'terminal',
			oneOf({ 1: 1, 2: 2, 3: 3, 5: 5 })(
				String(terminal('mouseWheelScrollSensitivity')),
			),
		],
		// each level of its zoom is a fifth more
		[
			'window',
			'zoom',
			'look',
			zoom === undefined ? undefined : clampZoom(1.2 ** zoom),
		],
	];
};

/** The words of the name of a theme, without the ones that only say it is one. */
const wordsOf = (name: string) =>
	name
		.toLowerCase()
		.split(/[\s()\-_]+/u)
		.filter((word) => word !== '' && word !== 'theme' && word !== 'color')
		.toSorted((one, other) => one.localeCompare(other))
		.join(' ');

const isSame = (key: string, one: Value, other: Value) =>
	key === 'fontFamily'
		? fontNames(String(one)).join() === fontNames(String(other)).join()
		: one === other;

const valueIn = (config: Config, section: Section, key: string) =>
	(config[section] as unknown as Record<string, Value>)[key]!;

/**
 * What a profile of VS Code has in another way than the app, and could be taken.
 *
 * @param profile - the profile
 * @param settings - the settings of the app
 * @param settings.config - the ones it has now
 * @param settings.factory - the ones it came with
 * @param settings.themes - the themes there are
 * @param settings.theme - the one on show
 *
 * @returns the rows; none when all is the same already
 */
export const importRows = (
	{ values }: Pick<EditorProfile, 'values'>,
	{
		config,
		factory,
		theme,
		themes,
	}: {
		config: Config;
		factory: Config;
		theme: { id: string; name: string };
		themes: readonly AppTheme[];
	},
): ImportRow[] => {
	const rows = translated(values).flatMap(
		([section, key, group, next]): ImportRow[] => {
			if (next === undefined) return [];

			const now = valueIn(config, section, key);

			return isSame(key, now, next)
				? []
				: [
						{
							group,
							id: `${section}.${key}`,
							// what was changed here was wanted here, and the zoom
							// is of the screen as much as of the person
							isSuggested:
								section !== 'window' &&
								isSame(
									key,
									now,
									valueIn(factory, section, key),
								),
							next,
							now,
						},
					];
		},
	);
	const named = values['workbench.colorTheme'];
	const words = typeof named === 'string' ? wordsOf(named) : '';
	const found =
		words === ''
			? undefined
			: themes.find(({ name }) => wordsOf(name) === words);

	if (found && found.id !== theme.id)
		rows.unshift({
			group: 'look',
			id: 'theme',
			isSuggested: theme.id === '',
			next: found.name,
			now: theme.name,
			theme: found,
		});

	return rows;
};

/**
 * The settings of the app with some values put in their places.
 *
 * @param config - the settings
 * @param rows - the values, by their places (`editor.fontSize`)
 *
 * @returns the settings
 */
export const withValues = (
	config: Config,
	rows: ReadonlyArray<{ id: string; value: Value }>,
): Config => {
	const sections = {
		editor: { ...config.editor },
		terminal: { ...config.terminal },
		window: { ...config.window },
	};

	for (const { id, value } of rows) {
		const [section, key] = id.split('.') as [Section, string];

		if (Object.hasOwn(sections, section) && key)
			(sections[section] as unknown as Record<string, Value>)[key] =
				value;
	}

	return { ...config, ...sections };
};
