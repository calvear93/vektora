import { type Options, type Plugin } from 'prettier';
import { extensionOf, languageOf } from '../language.model.ts';
import { FormatError } from './format.error.ts';
import { findOptions, type NearFiles } from './format.options.ts';

type PluginModule = Promise<unknown>;

const babel = (): PluginModule => import('prettier/plugins/babel');
const estree = (): PluginModule => import('prettier/plugins/estree');
const graphql = (): PluginModule => import('prettier/plugins/graphql');
const html = (): PluginModule => import('prettier/plugins/html');
const markdown = (): PluginModule => import('prettier/plugins/markdown');
const postcss = (): PluginModule => import('prettier/plugins/postcss');
const typescript = (): PluginModule => import('prettier/plugins/typescript');
const yaml = (): PluginModule => import('prettier/plugins/yaml');

interface Way {
	parser: string;
	plugins: ReadonlyArray<() => PluginModule>;
}

/** What Prettier formats each language with, by the id of the language. */
const WAYS: Readonly<Partial<Record<string, Way>>> = {
	css: { parser: 'css', plugins: [postcss] },
	graphql: { parser: 'graphql', plugins: [graphql] },
	html: { parser: 'html', plugins: [html, postcss, babel, estree] },
	javascript: { parser: 'babel', plugins: [babel, estree] },
	json: { parser: 'json', plugins: [babel, estree] },
	jsx: { parser: 'babel', plugins: [babel, estree] },
	less: { parser: 'less', plugins: [postcss] },
	markdown: { parser: 'markdown', plugins: [markdown, yaml] },
	scss: { parser: 'scss', plugins: [postcss] },
	tsx: { parser: 'typescript', plugins: [typescript, estree] },
	typescript: { parser: 'typescript', plugins: [typescript, estree] },
	yaml: { parser: 'yaml', plugins: [yaml] },
	vue: {
		parser: 'vue',
		plugins: [html, postcss, babel, typescript, estree],
	},
};

/** The extensions whose parser is not the one of their language; none for some. */
const PARSERS: Readonly<Partial<Record<string, string | null>>> = {
	ipynb: null,
	json5: 'json5',
	jsonc: 'jsonc',
	less: 'less',
	mdx: 'mdx',
	scss: 'scss',
	svelte: null,
};

/**
 * Whether a file can be formatted, by its language.
 *
 * @param path - the path of the file
 *
 * @returns whether it can
 */
export const canFormat = (path: string) => {
	const language = languageOf(path);

	return (
		language === 'objectscript' ||
		language === 'dbml' ||
		language === 'vdbml' ||
		(language !== undefined &&
			Object.hasOwn(WAYS, language) &&
			PARSERS[extensionOf(path)] !== null)
	);
};

/** The line a parser of Prettier complains about. */
const lineOf = (error: unknown) => {
	const { loc } = error as {
		loc?: { line?: number; start?: { line?: number } };
	};

	return loc?.start?.line ?? loc?.line;
};

const withPrettier = async (
	text: string,
	path: string,
	{ parser, plugins }: Way,
	options: Options,
) => {
	const [{ format }, ...loaded] = await Promise.all([
		import('prettier/standalone'),
		...plugins.map((load) => load()),
	]);

	const name = PARSERS[extensionOf(path)] ?? parser;
	const print = (from: string, by: string) =>
		format(from, {
			// not every reader of a JSONC takes one
			...(by === 'jsonc' && { trailingComma: 'none' }),
			...options,
			endOfLine: 'lf',
			filepath: path,
			parser: by,
			plugins: loaded as Plugin[],
		});

	try {
		const printed = await print(text, name);
		const isLine = (some: string) => !some.trim().includes('\n');

		if (name !== 'json' || !(isLine(text) || isLine(printed)))
			return printed;

		// Prettier leaves in one line the objects that fit in it. A JSON that is one line
		// is opened, for it to be read, and printed again: what it opened stays open
		return await print(await print(text, 'json-stringify'), name);
	} catch (error) {
		const line = lineOf(error);

		if (line === undefined) throw error;

		// the first line says what is wrong; the rest draws the code around it
		throw new FormatError(
			String((error as Error).message).split('\n')[0],
			line,
		);
	}
};

export interface Formatted {
	/** A configuration that is a program, which was not run. */
	skipped?: string;
	text: string;
}

/**
 * Formats the text of a file by its language, as the project says. How its lines end
 * is kept.
 *
 * @param path - the path of the file
 * @param text - its text
 * @param files - what reads the files around it
 *
 * @returns the text, formatted
 */
export const formatText = async (
	path: string,
	text: string,
	files: NearFiles,
): Promise<Formatted> => {
	const language = languageOf(path) ?? '';
	const mark = text.startsWith('\uFEFF') ? '\uFEFF' : '';
	const isWindows = text.includes('\r\n');
	const plain = text.slice(mark.length).replaceAll('\r\n', '\n');
	const finish = (formatted: string) =>
		mark + (isWindows ? formatted.replaceAll('\n', '\r\n') : formatted);

	if (language === 'objectscript') {
		const { formatObjectScript } = await import('./objectscript.format.ts');

		return { text: finish(formatObjectScript(plain)) };
	}

	if (language === 'dbml' || language === 'vdbml') {
		const { formatDbml } = await import('./dbml.format.ts');

		return { text: finish(formatDbml(plain)) };
	}

	const way = WAYS[language];

	if (!way || !canFormat(path)) throw new Error(`${path} has no formatter`);

	const { options, skipped } = await findOptions(path, plain, files);

	return {
		skipped,
		text: finish(await withPrettier(plain, path, way, options)),
	};
};
