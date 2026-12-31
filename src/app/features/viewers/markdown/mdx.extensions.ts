import { type TokenizerAndRendererExtension, type Tokens } from 'marked';
import {
	closingBrace,
	type JsxElement,
	type JsxScope,
	readElement,
	valueOf,
} from './jsx.reader.ts';
import { escapeHtml } from './markdown.html.ts';
import { drawComponent } from './mdx.components.ts';

/** A text without the step all its lines have: what is inside a tag is written one in. */
const dedent = (text: string) => {
	const steps = text
		.split('\n')
		.filter((line) => line.trim())
		.map((line) => /^[\t ]*/u.exec(line)![0].length);
	const step = Math.min(...steps, 99);

	return step > 0 && steps.length > 0
		? text.replaceAll(new RegExp(`^[\\t ]{1,${step}}`, 'gmu'), '')
		: text;
};

/** What `import` and `export` take: until an empty line that is in no brace. */
const readModule = (src: string) => {
	if (!/^(?:export|import)[\s*{]/u.test(src)) return undefined;

	const lines: string[] = [];
	let depth = 0;

	for (const line of src.split(/(?<=\n)/u)) {
		if (depth <= 0 && lines.length > 0 && !line.trim()) break;

		lines.push(line);
		depth +=
			(line.match(/[([{]/gu)?.length ?? 0) -
			(line.match(/[)\]}]/gu)?.length ?? 0);
	}

	return lines.join('');
};

const expressionHtml = (code: string, scope: JsxScope) => {
	const value = valueOf(code, scope);

	return value === undefined
		? `<code data-expression="">{${escapeHtml(code)}}</code>`
		: escapeHtml(value);
};

/**
 * What reads the MDX of a page: its components, its expressions and its module code.
 * Nothing of it is run.
 *
 * @param given - the values the page has by their name: what is at its top
 *
 * @returns the extensions
 */
export const createMdxExtensions = (
	given: JsxScope,
): TokenizerAndRendererExtension[] => {
	const scope: Record<string, string> = { ...given };

	return [
		{
			level: 'block',
			name: 'mdxModule',
			renderer: ({ text }) =>
				`<details data-module=""><summary></summary><pre><code class="language-tsx">${escapeHtml(String(text))}</code></pre></details>\n`,
			start: (src) => {
				const at = src.search(/\n(?:export|import)[\s*{]/u);

				return at === -1 ? undefined : at;
			},
			tokenizer: (src) => {
				const raw = readModule(src);

				if (!raw) return undefined;

				// `export const version = '2.1'` can be named further down
				for (const { groups } of raw.matchAll(
					/^export\s+const\s+(?<name>\w+)\s*=\s*(?<code>[^\n;]+)/gmu,
				)) {
					const value = valueOf(groups?.code ?? '', scope);

					if (groups && value !== undefined)
						scope[groups.name] = value;
				}

				return { raw, text: raw.trimEnd(), type: 'mdxModule' };
			},
		},
		{
			childTokens: ['tokens'],
			level: 'block',
			name: 'mdxElement',
			renderer(token) {
				const { element, tokens = [] } = token as Tokens.Generic & {
					element: JsxElement;
				};

				return drawComponent({
					body: this.parser.parse(tokens),
					inside: dedent(element.inside),
					isInline: false,
					name: element.name,
					props: element.props,
					scope,
				});
			},
			start: (src) => {
				const at = src.search(/\n[\t ]*<[\w>]/u);

				return at === -1 ? undefined : at;
			},
			tokenizer(src) {
				const space = /^[\t ]*/u.exec(src)![0];
				const element = readElement(src.slice(space.length));

				if (!element) return undefined;

				const rest = src.slice(space.length + element.end);
				const end = /^[\t ]*(?:\n+|$)/u.exec(rest);

				// text goes on after it: it is a part of a paragraph
				if (!end) return undefined;

				return {
					element,
					raw: space + element.raw + end[0],
					tokens: this.lexer.blockTokens(
						dedent(element.inside).replace(/^\n+/u, ''),
						[],
					),
					type: 'mdxElement',
				};
			},
		},
		{
			level: 'inline',
			name: 'mdxInline',
			renderer(token) {
				const { element, tokens = [] } = token as Tokens.Generic & {
					element: JsxElement;
				};

				return drawComponent({
					body: this.parser.parseInline(tokens),
					inside: element.inside,
					isInline: true,
					name: element.name,
					props: element.props,
					scope,
				});
			},
			start: (src) => {
				const at = src.search(/<[>a-z]/iu);

				return at === -1 ? undefined : at;
			},
			tokenizer(src) {
				const element = readElement(src);

				return element
					? {
							element,
							raw: element.raw,
							tokens: this.lexer.inlineTokens(element.inside),
							type: 'mdxInline',
						}
					: undefined;
			},
		},
		{
			level: 'inline',
			name: 'mdxExpression',
			renderer: ({ text }) => expressionHtml(String(text), scope),
			start: (src) => {
				const at = src.indexOf('{');

				return at === -1 ? undefined : at;
			},
			tokenizer: (src) => {
				if (!src.startsWith('{')) return undefined;

				const end = closingBrace(src, 0);

				return end === -1
					? undefined
					: {
							raw: src.slice(0, end + 1),
							text: src.slice(1, end),
							type: 'mdxExpression',
						};
			},
		},
	];
};
