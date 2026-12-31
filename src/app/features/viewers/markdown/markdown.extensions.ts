import { type TokenizerAndRendererExtension, type Tokens } from 'marked';
import {
	attributes,
	element,
	escapeHtml,
	foldHtml,
	noteHtml,
	noteKind,
} from './markdown.html.ts';

/*
 * What pages have besides what GitHub's Markdown is made of: maths, notes, footnotes,
 * marks, emoji, links between notes, lists of definitions and an index.
 */

type Extension = TokenizerAndRendererExtension;

/** Where a text may have the next one: the reader stops there to look. */
const startAt = (mark: string) => (src: string) => {
	const at = src.indexOf(mark);

	return at === -1 ? undefined : at;
};

const startLine = (expression: RegExp) => (src: string) => {
	const at = src.search(expression);

	return at === -1 ? undefined : at;
};

const mathHtml = (kind: 'block' | 'inline', text: string) => {
	const tag = kind === 'block' ? 'div' : 'span';

	return `<${tag} data-math="${kind}">${escapeHtml(text.trim())}</${tag}>`;
};

const mathBlock: Extension = {
	level: 'block',
	name: 'mathBlock',
	renderer: ({ text }) => `${mathHtml('block', String(text))}\n`,
	start: startLine(/\n {0,3}(?:\$\$|\\\[)/u),
	tokenizer: (src) => {
		const found =
			/^ {0,3}(?:\$\$(?<dollars>(?:[^$\\]|\\[\s\S]|\$(?!\$))+)\$\$|\\\[(?<brackets>(?:[^\\]|\\(?!\]))+)\\\])[\t ]*(?:\n|$)/u.exec(
				src,
			);

		return found
			? {
					raw: found[0],
					text: found.groups?.dollars ?? found.groups?.brackets ?? '',
					type: 'mathBlock',
				}
			: undefined;
	},
};

/** `$x$`: with no space inside its ends, and no digit after it, which would be money. */
const mathInline: Extension = {
	level: 'inline',
	name: 'mathInline',
	renderer: ({ isBlock, text }) =>
		mathHtml(isBlock ? 'block' : 'inline', String(text)),
	start: startLine(/\$|\\\(/u),
	tokenizer: (src) => {
		const found =
			/^(?:\$\$(?<double>(?:[^$\\]|\\[\s\S])+)\$\$|\$(?<single>(?:[^\s$\\]|\\.)(?:(?:[^\n$\\]|\\.)*(?:[^\s$\\]|\\.))?)\$(?!\d)|\\\((?<round>(?:[^\\]|\\(?!\)))+)\\\))/u.exec(
				src,
			);
		const { double, round, single } = found?.groups ?? {};

		return found
			? {
					// drawn in the line it is in, but as large as one of its own
					isBlock: double !== undefined,
					raw: found[0],
					text: double ?? single ?? round ?? '',
					type: 'mathInline',
				}
			: undefined;
	},
};

/** `> [!NOTE]`, as GitHub writes them; with a title and a fold, as Obsidian does. */
const alert: Extension = {
	childTokens: ['title', 'tokens'],
	level: 'block',
	name: 'alert',
	renderer(token) {
		const {
			fold,
			kind,
			title,
			tokens = [],
		} = token as Tokens.Generic & {
			title: Tokens.Generic[];
		};

		return noteHtml({
			body: this.parser.parse(tokens),
			fold: fold as 'closed' | 'open' | undefined,
			kind: noteKind(String(kind)) ?? 'note',
			title: this.parser.parseInline(title),
		});
	},
	start: startLine(/\n {0,3}>[\t ]*\[!/u),
	tokenizer(src) {
		const found =
			/^ {0,3}>[\t ]*\[!(?<kind>\w+)\](?<fold>[+-]?)(?<title>[^\n]*)(?:\n|$)(?<body>(?: {0,3}>[^\n]*(?:\n|$))*)/u.exec(
				src,
			);
		const {
			body = '',
			fold = '',
			kind = '',
			title = '',
		} = found?.groups ?? {};

		if (!found || !noteKind(kind)) return undefined;

		return {
			kind,
			fold: { '+': 'open', '-': 'closed' }[fold],
			raw: found[0],
			title: this.lexer.inlineTokens(title.trim()),
			tokens: this.lexer.blockTokens(
				body.replaceAll(/^ {0,3}> ?/gmu, ''),
				[],
			),
			type: 'alert',
		};
	},
};

/** `:::tip Title` … `:::`, as Docusaurus and VitePress write them. */
const container: Extension = {
	childTokens: ['title', 'tokens'],
	level: 'block',
	name: 'container',
	renderer(token) {
		const {
			kind,
			title,
			tokens = [],
		} = token as Tokens.Generic & {
			title: Tokens.Generic[];
		};
		const name = String(kind);
		const body = this.parser.parse(tokens);
		const head = this.parser.parseInline(title);

		if (name === 'details') return foldHtml(head, body);
		if (name === 'code-group' || name === 'tabs')
			return `<div data-tabs="">${body}</div>\n`;

		const known = noteKind(name);

		return known
			? noteHtml({ body, kind: known, title: head })
			: `<div data-group="">${body}</div>\n`;
	},
	start: startLine(/\n {0,3}:::/u),
	tokenizer(src) {
		const open =
			/^ {0,3}(?<colons>:{3,})[\t ]*(?<kind>[\w-]+)(?<title>(?:[^\w\n-][^\n]*)?)\n/u.exec(
				src,
			);

		if (!open?.groups) return undefined;

		const { colons, kind, title } = open.groups;
		const inside: string[] = [];
		let depth = 1;
		let raw = open[0];

		for (const line of src.slice(open[0].length).split(/(?<=\n)/u)) {
			const mark = /^ {0,3}(?<colons>:{3,})[\t ]*(?<name>[\w-]*)/u.exec(
				line,
			)?.groups;

			raw += line;
			if (mark?.name) depth += 1;
			// as many points as it opened with, or one of the ones inside it
			else if (mark && (depth > 1 || mark.colons.length >= colons.length))
				depth -= 1;
			if (depth === 0) break;

			inside.push(line);
		}

		return {
			kind,
			raw,
			// `:::tip[Title]` too
			title: this.lexer.inlineTokens(
				title.trim().replace(/^\[(?<text>.*)\]$/u, '$<text>'),
			),
			tokens: this.lexer.blockTokens(inside.join(''), []),
			type: 'container',
		};
	},
};

const mark: Extension = {
	level: 'inline',
	name: 'mark',
	renderer(token) {
		return `<mark>${this.parser.parseInline(token.tokens ?? [])}</mark>`;
	},
	start: startAt('=='),
	tokenizer(src) {
		const found = /^==(?<text>[^\s=](?:[^\n=]*[^\s=])?)==(?!=)/u.exec(src);

		return found
			? {
					raw: found[0],
					tokens: this.lexer.inlineTokens(found.groups?.text ?? ''),
					type: 'mark',
				}
			: undefined;
	},
};

/** `:rocket:`. Its picture is put later: which names there are is a list of its own. */
const emoji: Extension = {
	level: 'inline',
	name: 'emoji',
	renderer: ({ raw, text }) =>
		element('span', { 'data-emoji': String(text) }, escapeHtml(raw)),
	start: startLine(/:[\w+-]+:/u),
	tokenizer: (src) => {
		const found = /^:(?<name>[\da-z][\w+-]*|[+-]1):(?![\w:])/u.exec(src);

		return found
			? { raw: found[0], text: found.groups?.name, type: 'emoji' }
			: undefined;
	},
};

const TOC = /^(?:\[toc\]|\[\[_?toc_?\]\]|\$\{toc\})[\t ]*(?:\n|$)/iu;

const toc: Extension = {
	level: 'block',
	name: 'toc',
	renderer: () => '<div data-toc=""></div>\n',
	start: startLine(/\n(?:\[toc|\[\[_?toc|\$\{toc)/iu),
	tokenizer: (src) => {
		const found = TOC.exec(src);

		return found ? { raw: found[0], type: 'toc' } : undefined;
	},
};

/** `[[page]]` and `[[page#part|words]]`: a note beside this one. */
const wikiLink: Extension = {
	level: 'inline',
	name: 'wikiLink',
	renderer: ({ href, text }) =>
		element('a', { href: String(href) }, escapeHtml(String(text))),
	start: startAt('[['),
	tokenizer: (src) => {
		const found =
			/^\[\[(?<page>[^\n#[\]|]*)(?:#(?<part>[^\n[\]|]+))?(?:\|(?<words>[^\n[\]]+))?\]\]/u.exec(
				src,
			);
		const { page = '', part = '', words } = found?.groups ?? {};

		if (!found || !(page.trim() || part)) return undefined;

		const name = page.trim();
		// a page is named without what its file ends with
		const file = !name || /\.\w+$/u.test(name) ? name : `${name}.md`;

		const anchor = part && `#${encodeURIComponent(part.trim())}`;

		return {
			href: encodeURI(file) + anchor,
			raw: found[0],
			text:
				words?.trim() ??
				[name, part.trim()].filter(Boolean).join(' › '),
			type: 'wikiLink',
		};
	},
};

/** A term in a line, and what it means in the next ones, each after a `:`. */
const definitions: Extension = {
	childTokens: ['term', 'tokens'],
	level: 'block',
	name: 'definitions',
	renderer(token) {
		const { meanings, term } = token as Tokens.Generic & {
			meanings: Tokens.Generic[][];
			term: Tokens.Generic[];
		};

		const rows = [
			element('dt', {}, this.parser.parseInline(term)),
			...meanings.map((one) =>
				element('dd', {}, this.parser.parseInline(one)),
			),
		];

		return `${element('dl', {}, rows.join(''))}\n`;
	},
	start: startLine(/\n:[\t ]/u),
	tokenizer(src) {
		const found =
			/^(?<term>[^\s\d#*+\-:<>`|~][^\n]*)\n(?<meanings>(?::[\t ][^\n]+(?:\n|$))+)/u.exec(
				src,
			);

		if (!found?.groups) return undefined;

		return {
			meanings: found.groups.meanings
				.split('\n')
				.filter(Boolean)
				.map((line) => this.lexer.inlineTokens(line.slice(1).trim())),
			raw: found[0],
			term: this.lexer.inlineTokens(found.groups.term.trim()),
			type: 'definitions',
		};
	},
};

/** The footnotes of a page, as they are found and as they are named. */
interface Notes {
	/** What each one says, by its name. */
	said: Map<string, Tokens.Generic[]>;
	/** The names, in the order the text names them, with how many times it does. */
	used: Map<string, number>;
}

const footnoteOf = (notes: Notes): Extension[] => [
	{
		level: 'block',
		name: 'footnote',
		// they are all together at the end of the page
		renderer: () => '',
		start: startLine(/\n\[\^/u),
		tokenizer(src) {
			const found =
				/^\[\^(?<name>[^\s\]]+)\]:(?<first>[^\n]*(?:\n|$))(?<more>(?:(?:[\t ]*\n)*(?:\t| {2})[^\n]+(?:\n|$))*)/u.exec(
					src,
				);

			if (!found?.groups) return undefined;

			const { first, more, name } = found.groups;

			if (!notes.said.has(name))
				notes.said.set(
					name,
					this.lexer.blockTokens(
						first.trimStart() +
							more.replaceAll(/^(?:\t| {2,4})/gmu, ''),
						[],
					),
				);

			return { raw: found[0], type: 'footnote' };
		},
	},
	{
		level: 'inline',
		name: 'footnoteMark',
		renderer: ({ raw, text }) => {
			const name = String(text);

			// one that is said nowhere is just its text
			if (!notes.said.has(name)) return escapeHtml(raw);

			const times = (notes.used.get(name) ?? 0) + 1;

			notes.used.set(name, times);

			const number = [...notes.used.keys()].indexOf(name) + 1;
			const again = times > 1 ? `-${times}` : '';
			const id = `fnref-${name}${again}`;

			return element(
				'sup',
				{},
				element(
					'a',
					{ 'data-footnote': true, href: `#fn-${name}`, id },
					String(number),
				),
			);
		},
		start: startAt('[^'),
		tokenizer: (src) => {
			const found = /^\[\^(?<name>[^\s\]]+)\](?!:)/u.exec(src);

			return found
				? {
						raw: found[0],
						text: found.groups?.name,
						type: 'footnoteMark',
					}
				: undefined;
		},
	},
];

/**
 * The footnotes of a page, for its end.
 *
 * @param notes - the footnotes that were found
 * @param parse - makes the HTML of what one says
 *
 * @returns their HTML; nothing when the text names none
 */
export const footnotesHtml = (
	notes: Notes,
	parse: (tokens: Tokens.Generic[]) => string,
) => {
	const rows: string[] = [];

	// one may name another, which is then found on the way
	for (const [name] of notes.used) {
		const back = element(
			'a',
			{ 'data-footnote-back': true, href: `#fnref-${name}` },
			'↩',
		);

		rows.push(
			element(
				'li',
				{ id: `fn-${name}` },
				parse(notes.said.get(name) ?? []) + back,
			),
		);
	}

	return rows.length > 0
		? `<section data-footnotes=""><ol>${rows.join('\n')}</ol></section>\n`
		: '';
};

/**
 * What reads all this, for one page.
 *
 * @returns the extensions, and the footnotes they find
 */
export const createExtensions = () => {
	const notes: Notes = { said: new Map(), used: new Map() };

	return {
		notes,
		extensions: [
			mathBlock,
			mathInline,
			alert,
			container,
			toc,
			definitions,
			...footnoteOf(notes),
			mark,
			emoji,
			wikiLink,
		],
	};
};
