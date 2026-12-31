/*
 * The pieces of HTML the pages are made of. They say what each thing is with `data-`
 * attributes, which pass the cleaning; the page gives them their look and their
 * buttons once it is clean.
 */

const ESCAPES: Readonly<Record<string, string>> = {
	'"': '&quot;',
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
};

/**
 * A text as HTML shows it.
 *
 * @param text - the text
 *
 * @returns its HTML
 */
export const escapeHtml = (text: string) =>
	text.replaceAll(/["&<>]/gu, (char) => ESCAPES[char]);

/**
 * The attributes of a tag, the ones that have a value.
 *
 * @param values - each attribute with what it says; `true` for one that says nothing
 *
 * @returns them, ready to follow the name of the tag
 */
export const attributes = (
	values: Readonly<Record<string, boolean | string | undefined>>,
) =>
	Object.entries(values)
		.flatMap(([name, value]) => {
			if (value === undefined || value === false) return [];

			return [
				value === true
					? ` ${name}=""`
					: ` ${name}="${escapeHtml(value)}"`,
			];
		})
		.join('');

/**
 * A piece of HTML.
 *
 * @param name - its tag
 * @param values - its attributes
 * @param body - what is inside it, as HTML
 *
 * @returns its HTML
 */
export const element = (
	name: string,
	values: Readonly<Record<string, boolean | string | undefined>>,
	body: string,
) => `<${name}${attributes(values)}>${body}</${name}>`;

/** What a note is about: it chooses its colour, its icon and its name. */
export type NoteKind =
	'caution' | 'important' | 'note' | 'success' | 'tip' | 'warning';

const KINDS: Readonly<Record<string, NoteKind>> = {
	abstract: 'note',
	attention: 'warning',
	bug: 'caution',
	caution: 'caution',
	check: 'success',
	danger: 'caution',
	done: 'success',
	error: 'caution',
	example: 'important',
	fail: 'caution',
	failure: 'caution',
	faq: 'important',
	help: 'important',
	hint: 'tip',
	important: 'important',
	info: 'note',
	note: 'note',
	question: 'important',
	success: 'success',
	summary: 'note',
	tip: 'tip',
	tldr: 'note',
	todo: 'note',
	warn: 'warning',
	warning: 'warning',
};

/**
 * The kind of note a word names, as GitHub, Obsidian and Docusaurus write them.
 *
 * @param word - the word
 *
 * @returns its kind; nothing when it names none
 */
export const noteKind = (word: string): NoteKind | undefined => {
	const name = word.toLowerCase();

	return Object.hasOwn(KINDS, name) ? KINDS[name] : undefined;
};

export interface Note {
	/** What it says, as HTML. */
	body: string;
	kind: NoteKind;
	/** Whether it can be folded, and how it starts. */
	fold?: 'closed' | 'open';
	/** Its title, as HTML; the name of its kind when it has none. */
	title?: string;
}

/**
 * A note set apart from the text.
 *
 * @param note - the note
 *
 * @returns its HTML
 */
export const noteHtml = ({ body, fold, kind, title }: Note) => {
	const [outer, head] = fold ? ['details', 'summary'] : ['div', 'p'];
	const open = attributes({ 'data-note': kind, open: fold === 'open' });

	return `<${outer}${open}><${head} data-note-title="">${title ?? ''}</${head}>\n${body}</${outer}>\n`;
};

/**
 * What can be unfolded.
 *
 * @param title - what is always seen, as HTML
 * @param body - what is folded, as HTML
 * @param isOpen - whether it starts unfolded
 *
 * @returns its HTML
 */
export const foldHtml = (title: string, body: string, isOpen = false) =>
	`<details data-fold=""${isOpen ? ' open=""' : ''}><summary>${title}</summary>\n${body}</details>\n`;

/** What the words after the fence of a block of code say of it. */
export interface CodeInfo {
	language: string;
	/** Whether its lines have a number. */
	hasNumbers: boolean;
	/** The lines that stand out, from the first one of the block. */
	marks: string;
	/** The number of its first line. */
	start: number;
	title: string;
}

/**
 * Reads what follows the fence of a block: `ts title="a.ts" {1,3-5} showLineNumbers`,
 * `ts:src/a.ts`, or `12:15:src/a.ts`, as agents name a piece of a file.
 *
 * @param info - what follows the fence
 *
 * @returns what it says
 */
export const readCodeInfo = (info: string): CodeInfo => {
	const [first = '', ...others] = info.trim().split(/\s+/u);
	const rest = others.join(' ');
	const piece = /^(?<from>\d+):\d+:(?<path>\S+)$/u.exec(first)?.groups;
	const named = /^(?<name>[\w#+-]+):(?<path>[^\s./]*[./]\S*)$/u.exec(
		first,
	)?.groups;
	const path = piece?.path ?? named?.path ?? '';
	const extension = /\.(?<extension>\w+)$/u.exec(path)?.groups?.extension;
	const quoted =
		/\b(?:file|filename|title)=(?:"(?<double>[^"]*)"|'(?<single>[^']*)'|(?<bare>[^\s{]+))/u.exec(
			rest,
		)?.groups;
	const start = Number(
		piece?.from ??
			/\b(?:showlinenumbers=|start(?:line)?=)\{?(?<at>\d+)/iu.exec(rest)
				?.groups?.at ??
			1,
	);

	return {
		start,
		hasNumbers:
			piece !== undefined ||
			/\b(?:line-?numbers|numberlines|showlinenumbers|start(?:line)?=)/iu.test(
				rest,
			),
		language: piece
			? (extension ?? '')
			: (named?.name ?? first.replace(/^\{.*/u, '')),
		marks:
			/(?:^|\s)\{(?<marks>[\s\d,-]+)\}/u.exec(info)?.groups?.marks ?? '',
		title: quoted?.double ?? quoted?.single ?? quoted?.bare ?? path,
	};
};

/**
 * The lines a mark names.
 *
 * @param marks - the lines and the runs of them (`1,3-5`)
 *
 * @returns whether each line is one of them
 */
export const readMarks = (marks: string) => {
	const runs = marks.split(',').flatMap((run) => {
		const [from, to = from] = run.split('-').map(Number);

		return from > 0 && to >= from ? [{ from, to }] : [];
	});

	return (line: number) =>
		runs.some(({ from, to }) => line >= from && line <= to);
};

/**
 * A block of code.
 *
 * @param text - the code
 * @param info - what follows its fence
 *
 * @returns its HTML
 */
export const codeHtml = (text: string, info: string) => {
	const { hasNumbers, language, marks, start, title } = readCodeInfo(info);
	const code = `${text.replace(/\n$/u, '')}\n`;

	if (
		language === 'math' ||
		language === 'katex' ||
		language === 'latex-math'
	)
		return `<div data-math="block">${escapeHtml(text)}</div>\n`;

	const inside = element(
		'code',
		{ class: language ? `language-${language}` : undefined },
		escapeHtml(code),
	);
	const block = element(
		'pre',
		{
			'data-marks': marks || undefined,
			'data-start': hasNumbers ? String(start) : undefined,
			'data-title': title || undefined,
		},
		inside,
	);

	return `${block}\n`;
};
