import createPurify from 'dompurify';

/*
 * A page, or a part of it, as another program takes it. Teams and Outlook read the HTML of
 * the clipboard, and keep of it only the plain tags and the style each one has written on
 * it; the rest take the text.
 */

const TAGS = [
	...['a', 'b', 'blockquote', 'br', 'code', 'del', 'em', 'hr', 'i', 'li'],
	...['ol', 'p', 'pre', 's', 'strong', 'table', 'tbody', 'td', 'th'],
	...['thead', 'tr', 'ul', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
];

const MONO = 'font-family:Consolas,monospace';
const CELL = 'border:1px solid #bfbfbf;padding:4px 8px';

/** What a mail does not draw unless it is told on each tag. */
const STYLES: Readonly<Record<string, string>> = {
	blockquote: 'border-left:3px solid #bfbfbf;margin:0;padding-left:10px',
	code: MONO,
	pre: MONO,
	table: 'border-collapse:collapse',
	td: CELL,
	th: `${CELL};text-align:left`,
};

const pageOf = (html: string) =>
	new DOMParser().parseFromString(html, 'text/html').body;

/** What a page has to be used and not to be read: its buttons, and the marks it draws. */
const NOT_TEXT = 'button, svg, [aria-hidden="true"]';

/**
 * A page as HTML to paste: only what a mail has, with nothing that runs or is fetched.
 *
 * @param html - its HTML
 *
 * @returns the HTML to paste
 */
export const pageHtml = (html: string) => {
	const source = pageOf(html);

	for (const part of source.querySelectorAll(NOT_TEXT)) part.remove();

	const body = pageOf(
		createPurify(globalThis.window).sanitize(
			source.innerHTML.replaceAll(/<br>\s*/gu, '<br>'),
			{
				ALLOWED_ATTR: ['align', 'href', 'start'],
				ALLOWED_TAGS: TAGS,
				ALLOWED_URI_REGEXP: /^(?:https?|mailto|tel):/iu,
			},
		),
	);

	for (const element of body.querySelectorAll('*')) {
		const style = STYLES[element.localName];

		if (style) element.setAttribute('style', style);
	}

	return body.innerHTML.trim();
};

const BLOCKS = /^(?:blockquote|h[1-6]|hr|ol|p|pre|table|ul)$/u;

/** The text of a page, tag by tag: each kind of them is written its own way. */
const textOf = {
	/** What has blocks in it, with a blank line between them. */
	blocks: (parent: Node) => {
		let text = '';
		let isAfterBlock = false;

		for (const node of parent.childNodes) {
			const isBlock =
				node instanceof Element && BLOCKS.test(node.localName);
			const said = textOf.node(node);

			// the blanks between two blocks are of the HTML
			if (isAfterBlock && !isBlock && !said.trim()) continue;
			if (text.trim() && (isBlock || isAfterBlock))
				text = `${text.trimEnd()}\n\n`;
			text += said;
			isAfterBlock = isBlock;
		}

		return text.trim();
	},
	line: (parent: Node): string =>
		[...parent.childNodes].map((node) => textOf.node(node)).join(''),
	link: (link: Element) => {
		const label = textOf.line(link);
		const href = (link.getAttribute('href') ?? '').replace(/^mailto:/u, '');

		return href && href !== label ? `${label} (${href})` : label;
	},
	list: (list: Element) => {
		const start = Number(list.getAttribute('start') ?? 1);

		return [...list.children]
			.map((item, index) => {
				const mark =
					list.localName === 'ol' ? `${start + index}. ` : '- ';
				const margin = ' '.repeat(mark.length);

				return textOf
					.blocks(item)
					.split('\n')
					.filter((line) => line.trim() !== '')
					.map((line, at) => (at === 0 ? mark : margin) + line)
					.join('\n');
			})
			.join('\n');
	},
	node: (node: Node): string => {
		if (!(node instanceof Element))
			// a line break of the HTML is a blank: the ones of the text are tags
			return (node.textContent ?? '').replaceAll(/\s+/gu, ' ');

		switch (node.localName) {
			case 'a':
				return textOf.link(node);
			case 'br':
				return '\n';
			case 'hr':
				return '---';
			case 'ol':
			case 'ul':
				return textOf.list(node);
			case 'pre':
				return node.textContent.trimEnd();
			case 'table':
				return textOf.table(node);
			default:
				return BLOCKS.test(node.localName)
					? textOf.blocks(node)
					: textOf.line(node);
		}
	},
	/** As a spreadsheet takes it. */
	table: (table: Element) =>
		[...table.querySelectorAll('tr')]
			.map((row) =>
				[...row.children]
					.map((cell) => textOf.line(cell).trim())
					.join('\t'),
			)
			.join('\n'),
};

/**
 * A page as text to paste where there is no format: its marks are gone, its lists and its
 * lines stay.
 *
 * @param html - its HTML
 *
 * @returns its text
 */
export const pageText = (html: string) =>
	textOf
		.blocks(pageOf(pageHtml(html)))
		.split('\n')
		.map((line) => line.trimEnd())
		.join('\n');

/**
 * Copies a page with its format, for a mail or a chat, and as text for the rest.
 *
 * @param html - its HTML
 */
export const copyPage = (html: string): Promise<void> => {
	const blob = (type: string, text: string) => new Blob([text], { type });

	return navigator.clipboard.write([
		new ClipboardItem({
			'text/html': blob('text/html', pageHtml(html)),
			'text/plain': blob('text/plain', pageText(html)),
		}),
	]);
};
