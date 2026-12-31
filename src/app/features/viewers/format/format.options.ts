import { type Options } from 'prettier';
import { joinPath, nameOf, parentOf } from '../../files/files.model.ts';

/** What reads the files around a document: the bridge, or what a test has. */
export interface NearFiles {
	/** The names of what is in a folder. */
	list: (folder: string) => Promise<string[]>;
	read: (path: string) => Promise<string>;
}

/** How many folders up a configuration is looked for. */
const FOLDERS = 24;

type Values = Record<string, unknown>;

/**
 * The options that are taken from a file, with what each may be. A configuration is a
 * file of a stranger: it chooses how the text looks and nothing else, so what names a
 * program (`plugins`) is not here.
 */
const KNOWN: Readonly<
	Record<string, 'boolean' | 'number' | readonly string[]>
> = {
	arrowParens: ['always', 'avoid'],
	bracketSameLine: 'boolean',
	bracketSpacing: 'boolean',
	embeddedLanguageFormatting: ['auto', 'off'],
	experimentalOperatorPosition: ['end', 'start'],
	experimentalTernaries: 'boolean',
	htmlWhitespaceSensitivity: ['css', 'ignore', 'strict'],
	jsxSingleQuote: 'boolean',
	objectWrap: ['collapse', 'preserve'],
	printWidth: 'number',
	proseWrap: ['always', 'never', 'preserve'],
	quoteProps: ['as-needed', 'consistent', 'preserve'],
	semi: 'boolean',
	singleAttributePerLine: 'boolean',
	singleQuote: 'boolean',
	tabWidth: 'number',
	trailingComma: ['all', 'es5', 'none'],
	useTabs: 'boolean',
	vueIndentScriptAndStyle: 'boolean',
};

const isRecord = (value: unknown): value is Values =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const pickKnown = (values: Values): Options =>
	Object.fromEntries(
		Object.entries(values).filter(([name, value]) => {
			const kind = Object.hasOwn(KNOWN, name) ? KNOWN[name] : undefined;

			if (kind === 'number')
				return (
					Number.isInteger(value) &&
					Number(value) >= 0 &&
					Number(value) <= 1000
				);
			if (kind === 'boolean') return typeof value === 'boolean';

			return kind?.includes(String(value)) ?? false;
		}),
	);

/**
 * Whether a path is of a pattern, as Prettier and EditorConfig write them: `*`, `**`,
 * `?`, `[ab]` and `{a,b}`. With no slash, only the name counts.
 *
 * @param pattern - the pattern
 * @param path - the path, from the folder of the configuration
 *
 * @returns whether it is
 */
export const isOfPattern = (pattern: string, path: string) => {
	const hasFolder = pattern.includes('/');
	const parts =
		pattern
			.replace(/^\//u, '')
			.match(/\*\*\/?|[*,?{}]|\[[^[\]]*\]|[^*,?[{}]+|\[/gu) ?? [];
	let depth = 0;
	const source = parts
		.map((part) => {
			if (part === '**/') return '(?:.*/)?';
			if (part === '**') return '.*';
			if (part === '*') return '[^/]*';
			if (part === '?') return '[^/]';
			if (part === '{') {
				depth += 1;

				return '(?:';
			}
			if (part === '}' && depth > 0) {
				depth -= 1;

				return ')';
			}
			if (part === ',' && depth > 0) return '|';
			if (/^\[.+\]$/u.test(part))
				return `[${part.slice(1, -1).replace(/^!/u, '^').replaceAll('\\', '\\\\')}]`;

			return part.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);
		})
		.join('');

	if (depth > 0) return false;

	try {
		return new RegExp(`^${source}$`, 'u').test(
			hasFolder ? path : nameOf(path),
		);
	} catch {
		return false;
	}
};

/** A value of a plain configuration: a switch, a number or a word, quoted or not. */
const plainValue = (raw: string) => {
	const word = raw.trim();
	const quote = word.charAt(0);

	if (quote === '"' || quote === "'")
		return word.slice(1, word.indexOf(quote, 1));

	const value = word.split(/\s#/u, 1)[0].trim();

	if (value === 'true' || value === 'false') return value === 'true';

	return /^\d+$/u.test(value) ? Number(value) : value;
};

/** Reads `key: value` lines: all a simple YAML configuration has. */
const readPlain = (text: string): Values =>
	Object.fromEntries(
		text.split(/\r?\n/u).flatMap((line) => {
			const at = line.indexOf(':');
			const name = line.slice(0, Math.max(at, 0)).trimEnd();

			// what is under another key (its `overrides`) is not of the whole file
			return /^\w+$/u.test(name)
				? [[name, plainValue(line.slice(at + 1))]]
				: [];
		}),
	);

const readValues = (text: string): Values | undefined => {
	try {
		const values: unknown = JSON.parse(text);

		return isRecord(values) ? values : undefined;
	} catch {
		const values = readPlain(text);

		return Object.keys(values).length > 0 ? values : undefined;
	}
};

/**
 * What a configuration of Prettier says of a file.
 *
 * @param values - what the configuration has
 * @param path - the path of the file, from the folder of the configuration
 *
 * @returns the options
 */
export const optionsOf = (values: Values, path: string): Options => {
	const overrides = Array.isArray(values.overrides) ? values.overrides : [];

	return Object.assign(
		pickKnown(values),
		...overrides
			.filter(isRecord)
			.map(({ excludeFiles, files, options }) => {
				const isOf = (patterns: unknown) =>
					[patterns]
						.flat()
						.some(
							(pattern) =>
								typeof pattern === 'string' &&
								isOfPattern(pattern, path),
						);

				return isOf(files) && !isOf(excludeFiles) && isRecord(options)
					? pickKnown(options)
					: {};
			}),
	) as Options;
};

/**
 * What an `.editorconfig` says of a file.
 *
 * @param text - the text of the `.editorconfig`
 * @param path - the path of the file, from the folder of the configuration
 *
 * @returns the options, and whether no folder above has a say
 */
export const readEditorConfig = (text: string, path: string) => {
	const values: Record<string, string> = {};
	let isOurs = false;
	let isRoot = false;
	let hasSection = false;

	for (const raw of text.split(/\r?\n/u)) {
		const line = raw.trim();

		if (line.startsWith('[') && line.endsWith(']')) {
			hasSection = true;
			isOurs = isOfPattern(line.slice(1, -1), path);
			continue;
		}

		const [, name, value] =
			/^(?<name>[\w-]+)\s*[:=](?<value>[^#;]+)/u.exec(line) ?? [];

		if (!name) continue;

		const said = value.trim().toLowerCase();

		if (!hasSection && name === 'root') isRoot = said === 'true';
		else if (isOurs) values[name.toLowerCase()] = said;
	}

	const width = Number(
		values.indent_size === 'tab' || !values.indent_size
			? values.tab_width
			: values.indent_size,
	);
	const print = Number(values.max_line_length);

	return {
		isRoot,
		options: pickKnown({
			...(values.indent_style && {
				useTabs: values.indent_style === 'tab',
			}),
			...(width > 0 && { tabWidth: width }),
			...(print > 0 && { printWidth: print }),
		}),
	};
};

/**
 * How a text is indented already.
 *
 * @param text - the text
 *
 * @returns the options that keep it so; none when nothing is indented
 */
export const indentOf = (text: string): Options => {
	const starts = text
		.split('\n', 2000)
		.flatMap((line) => /^(?:\t+| {2,})(?=\S)/u.exec(line)?.[0] ?? []);
	const tabs = starts.filter((start) => start.startsWith('\t')).length;

	if (starts.length === 0) return {};
	if (tabs * 2 >= starts.length) return { useTabs: true };

	const width = Math.min(
		...starts
			.filter((start) => start.startsWith(' '))
			.map((start) => start.length),
	);

	return { tabWidth: Math.min(width, 8), useTabs: false };
};

const PLAIN_NAMES = [
	'.prettierrc',
	'.prettierrc.json',
	'.prettierrc.yaml',
	'.prettierrc.yml',
];

/** The configurations that are programs: they are never run. */
const PROGRAM = /^(?:\.prettierrc|prettier\.config)\.[cm]?[jt]s$/u;

export interface FoundOptions {
	options: Options;
	/** A configuration that is a program: it was not run, and may say otherwise. */
	skipped?: string;
}

/**
 * How a file is to be formatted: what the closest configuration of Prettier says, over
 * what the closest `.editorconfig` does; with none, as the file is indented already.
 *
 * @param path - the path of the file
 * @param text - its text
 * @param files - what reads the files around it
 *
 * @returns the options
 */
export const findOptions = async (
	path: string,
	text: string,
	files: NearFiles,
): Promise<FoundOptions> => {
	const from = (folder: string) => path.slice(folder.length + 1);
	let editor: Options = {};
	let ours: Options | undefined;
	let isEditorDone = false;
	let hasEditor = false;
	let skipped: string | undefined;
	let folder = parentOf(path);

	for (let count = 0; count < FOLDERS && folder; count += 1) {
		// one folder after another: the closest one that says something is enough
		// eslint-disable-next-line no-await-in-loop -- as above
		const names = new Set(await files.list(folder).catch(() => []));
		const read = (name: string) =>
			names.has(name)
				? files.read(joinPath(folder, name)).catch(() => undefined)
				: Promise.resolve(undefined);

		if (!ours && !skipped) {
			for (const name of PLAIN_NAMES) {
				// eslint-disable-next-line no-await-in-loop -- the first one counts
				const found = await read(name);
				const values =
					found === undefined ? undefined : readValues(found);

				if (values) {
					ours = optionsOf(values, from(folder));
					break;
				}
			}

			if (!ours) {
				// eslint-disable-next-line no-await-in-loop -- as above
				const found = await read('package.json');
				const values =
					found === undefined ? undefined : readValues(found);

				if (isRecord(values?.prettier))
					ours = optionsOf(values.prettier, from(folder));
			}

			if (!ours) skipped = [...names].find((name) => PROGRAM.test(name));
		}

		if (!isEditorDone) {
			// eslint-disable-next-line no-await-in-loop -- as above
			const found = await read('.editorconfig');

			if (found !== undefined) {
				const { isRoot, options } = readEditorConfig(
					found,
					from(folder),
				);

				hasEditor ||= Object.keys(options).length > 0;
				editor = { ...options, ...editor };
				isEditorDone = isRoot;
			}
		}

		const next = parentOf(folder);

		if ((ours && isEditorDone) || next === folder) break;

		folder = next;
	}

	return {
		skipped,
		options: {
			...(!hasEditor && !ours && indentOf(text)),
			...editor,
			...ours,
		},
	};
};
