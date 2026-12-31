import { Marked, type Token, type Tokens } from 'marked';
import { createExtensions, footnotesHtml } from './markdown.extensions.ts';
import { codeHtml, escapeHtml } from './markdown.html.ts';
import { createMdxExtensions } from './mdx.extensions.ts';

/** What a page says of itself at its top, between two `---`. */
export interface FrontMatter {
	/** How much of the text it takes; none when there is none. */
	raw: string;
	/** Each thing it says, as it is written. */
	values: Record<string, string>;
}

/**
 * Reads what a page says of itself at its top.
 *
 * @param text - the text of the page
 *
 * @returns what it says
 */
export const readFrontMatter = (text: string): FrontMatter => {
	const mark = /^(?:---|\+\+\+)(?=[\t ]*\n)/u.exec(text)?.[0];
	const lines = mark ? text.split('\n') : [];
	const end = lines.findIndex(
		(line, index) => index > 0 && line.trimEnd() === mark,
	);
	const values: Record<string, string> = {};
	let name = '';

	if (end === -1) return { raw: '', values };

	for (const line of lines.slice(1, end)) {
		const at = line.search(mark === '---' ? /:(?:\s|$)/u : /=/u);

		if (at > 0 && /^[\w$-]/u.test(line)) {
			name = line.slice(0, at).trim();
			values[name] = line
				.slice(at + 1)
				.trim()
				.replace(/^(?<quote>["'])(?<text>.*)\k<quote>$/u, '$<text>');
		} else if (name && line.trim())
			// what is under a name is a part of what it says
			values[name] = `${values[name]}\n${line}`.trim();
	}

	return { raw: `${lines.slice(0, end + 1).join('\n')}\n`, values };
};

const frontHtml = (values: Record<string, string>) => {
	const rows = Object.entries(values).map(([name, value]) => {
		// a short list is read better in its line
		const items = /^(?:- [^\n:]+(?:\n\s*|$))+$/u.test(value)
			? value.split('\n').map((line) => line.trim().slice(2))
			: undefined;

		return `<tr><th>${escapeHtml(name)}</th><td>${escapeHtml(items?.join(', ') ?? value)}</td></tr>`;
	});

	return rows.length > 0
		? `<table data-front=""><tbody>${rows.join('')}</tbody></table>\n`
		: '';
};

const newLines = (text: string) => text.split('\n').length - 1;

/** Says, before each block of a page, the line of the text it comes from. */
const withLines = (tokens: readonly Token[], first: number) => {
	const out: Token[] = [];
	let line = first;

	for (const token of tokens) {
		// what is loose in the page is joined by the reader: nothing goes between
		if (
			token.type !== 'space' &&
			token.type !== 'def' &&
			out.at(-1)?.type !== 'text'
		)
			out.push({
				block: true,
				pre: false,
				raw: '',
				text: `<span data-line="${line}" hidden></span>`,
				type: 'html',
			} as Tokens.HTML);

		out.push(token);
		line += newLines(token.raw);
	}

	return out;
};

/**
 * The HTML a text of Markdown makes, as it is written: it has still to be cleaned.
 *
 * @param text - the Markdown
 * @param isMdx - whether it is a page of MDX, with its components
 *
 * @returns its HTML
 */
export const parseMarkdown = (text: string, isMdx = false) => {
	const source = text.replace(/^\ufeff/u, '').replaceAll('\r\n', '\n');
	const { raw, values } = readFrontMatter(source);
	const { extensions, notes } = createExtensions();
	const names = Object.entries(values).flatMap(([name, value]) => [
		[`frontmatter.${name}`, value],
		[`frontMatter.${name}`, value],
	]);
	const marked = new Marked({
		extensions: [
			...extensions,
			...(isMdx
				? createMdxExtensions(
						Object.fromEntries(names) as Record<string, string>,
					)
				: []),
		],
		gfm: true,
		renderer: {
			code: ({ lang, text: code }) => codeHtml(code, lang ?? ''),
		},
	});
	const tokens = marked.lexer(source.slice(raw.length));
	const body = marked.parser(withLines(tokens, 1 + newLines(raw)));

	return (
		frontHtml(values) +
		body +
		footnotesHtml(notes, (said) => marked.parser(said))
	);
};

/** The box of a task, at the start of a line of a list. */
const TASK =
	/^(?<before>(?:[\t ]*>)*[\t ]*(?:(?:[*+-]|\d{1,9}[).])[\t ]+)+\[)(?<box>[ x])(?=\][\t ]+\S)/iu;

/** The lines of a text that have a task, leaving out the ones inside code. */
const taskLines = (lines: readonly string[]) => {
	const found: number[] = [];
	let fence = '';

	for (const [index, line] of lines.entries()) {
		const mark =
			/^(?:[\t ]*>)*[\t ]*(?:(?:[*+-]|\d{1,9}[).])[\t ]+)?(?<mark>`{3,}|~{3,})/u.exec(
				line,
			)?.groups?.mark;

		if (fence) {
			if (mark?.startsWith(fence)) fence = '';
		} else if (mark) fence = mark;
		else if (TASK.test(line)) found.push(index);
	}

	return found;
};

/**
 * Marks a task of a page as done, or not done.
 *
 * @param text - the text of the page
 * @param index - which of its tasks, from 0
 * @param count - how many the page shows: with another number of them in the text, it
 * is not known which is which, and nothing is changed
 *
 * @returns the text with the task changed; nothing when it cannot be told
 */
export const toggleTask = (text: string, index: number, count: number) => {
	const lines = text.split('\n');
	const tasks = taskLines(lines);

	if (tasks.length !== count || !(index in tasks)) return undefined;

	const at = tasks[index];

	lines[at] = lines[at].replace(
		TASK,
		(_, before: string, box: string) =>
			`${before}${box === ' ' ? 'x' : ' '}`,
	);

	return lines.join('\n');
};
