import { describe, expect, test } from 'vitest';
import { readCodeInfo, readMarks } from './markdown.html.ts';
import {
	parseMarkdown,
	readFrontMatter,
	toggleTask,
} from './markdown.parse.ts';

/** The HTML of a page, without what says the line of each block. */
const html = (text: string, isMdx = false) =>
	parseMarkdown(text, isMdx)
		.replaceAll(/<span data-line="\d+" hidden><\/span>/gu, '')
		.trim();

describe('what a page says of itself', () => {
	test('is read, and is not a part of its text', () => {
		const text = '---\ntitle: "One: two"\ntags:\n  - a\n  - b\n---\n# Hi\n';

		expect(readFrontMatter(text).values).toStrictEqual({
			tags: '- a\n  - b',
			title: 'One: two',
		});
		expect(html(text)).toContain('<th>tags</th><td>a, b</td>');
		expect(html(text)).toContain('<h1>Hi</h1>');
	});

	test('a line at the top is only a line', () => {
		expect(html('---\n\ntext')).toBe('<hr>\n<p>text</p>');
	});
});

describe('maths', () => {
	test('in a line, in a block and in its fence', () => {
		expect(html('so $a_1 * b_1$ is')).toBe(
			'<p>so <span data-math="inline">a_1 * b_1</span> is</p>',
		);
		expect(html('$$\nx < y\n$$')).toBe(
			'<div data-math="block">x &lt; y</div>',
		);
		expect(html('```math\nx\n```')).toBe('<div data-math="block">x</div>');
		expect(html(String.raw`\(x\)`)).toContain('data-math="inline">x<');
	});

	test('money is not maths', () => {
		for (const text of [
			'from $5 to $10',
			'US$5 and US$6',
			String.raw`\$x\$`,
		])
			expect(html(text)).not.toContain('data-math');
	});
});

describe('notes', () => {
	test('as GitHub writes them', () => {
		expect(html('> [!WARNING]\n> Do **not**.')).toBe(
			'<div data-note="warning"><p data-note-title=""></p>\n<p>Do <strong>not</strong>.</p>\n</div>',
		);
	});

	test('with a title, and folded', () => {
		expect(html('> [!tip]- A *title*\n> text')).toBe(
			'<details data-note="tip"><summary data-note-title="">A <em>title</em></summary>\n<p>text</p>\n</details>',
		);
		expect(html('> [!nothing]\n> text')).toContain('<blockquote>');
	});

	test('between points, one inside another', () => {
		const page = html(
			':::danger Careful\none\n\n:::note\ntwo\n:::\n\nthree\n:::\n\nafter',
		);

		expect(page).toMatch(
			/^<div data-note="caution"><p data-note-title="">Careful<\/p>/u,
		);
		expect(page).toMatch(/<p>three<\/p>\n<\/div>\n<p>after<\/p>$/u);
	});
});

describe('footnotes', () => {
	test('are numbered as the text names them, and are at its end', () => {
		const page = html(
			'b[^b] a[^a] b[^b] c[^c]\n\n[^a]: A\n[^b]: B\n    more',
		);

		expect(page).toContain(
			'<a data-footnote="" href="#fn-b" id="fnref-b">1</a>',
		);
		expect(page).toContain('id="fnref-b-2">1</a>');
		expect(page).toContain('id="fnref-a">2</a>');
		// one that is said nowhere is its text
		expect(page).toContain('c[^c]');
		expect(page.indexOf('<li id="fn-b">')).toBeLessThan(
			page.indexOf('<li id="fn-a">'),
		);
	});
});

describe('the rest', () => {
	test.each([
		['a ==mark== here', '<mark>mark</mark>'],
		['a == b == c', 'a == b == c'],
		['go :rocket:', '<span data-emoji="rocket">:rocket:</span>'],
		['at 10:30:45', 'at 10:30:45'],
		['[[Some page]]', '<a href="Some%20page.md">Some page</a>'],
		['[[a.txt#One|words]]', '<a href="a.txt#One">words</a>'],
		['[TOC]', '<div data-toc=""></div>'],
		['Term\n: what it is', '<dl><dt>Term</dt><dd>what it is</dd></dl>'],
	])('%s', (text, expected) => {
		expect(html(text)).toContain(expected);
	});

	test('nothing of this is read inside code', () => {
		expect(html('`$x$ ==y== :rocket: [[z]] {a}`', true)).toBe(
			'<p><code>$x$ ==y== :rocket: [[z]] {a}</code></p>',
		);
	});

	test('each block is told the line it comes from', () => {
		expect(
			[
				...parseMarkdown(
					'---\na: b\n---\n# One\n\ntext\nmore\n\n- x\n\n\n```\ncode\n```',
				).matchAll(/data-line="(?<line>\d+)"/gu),
			].map(({ groups }) => groups?.line),
		).toStrictEqual(['4', '6', '9', '12']);
	});
});

describe('a block of code', () => {
	test.each([
		['ts', { language: 'ts', title: '' }],
		['ts:src/a.ts', { language: 'ts', title: 'src/a.ts' }],
		[
			'12:15:src/a.py',
			{ hasNumbers: true, language: 'py', start: 12, title: 'src/a.py' },
		],
		[
			'js {1,3-4} title="a b.js" showLineNumbers',
			{
				hasNumbers: true,
				language: 'js',
				marks: '1,3-4',
				title: 'a b.js',
			},
		],
	])('%s', (info, expected) => {
		expect(readCodeInfo(info)).toMatchObject(expected);
	});

	test('the lines it marks', () => {
		const isMarked = readMarks('1,3-4');

		expect([1, 2, 3, 4, 5].map((line) => isMarked(line))).toStrictEqual([
			true,
			false,
			true,
			true,
			false,
		]);
	});
});

describe('MDX', () => {
	test('its components are drawn, with Markdown inside', () => {
		expect(
			html(
				'<Callout type="warning" title="Hey">\n  Some **text**.\n</Callout>',
				true,
			),
		).toBe(
			'<div data-note="warning"><p data-note-title="">Hey</p>\n<p>Some <strong>text</strong>.</p>\n</div>',
		);
		expect(
			html(
				'<Tabs>\n  <TabItem label="A">\n    one\n  </TabItem>\n  <TabItem label="B">two</TabItem>\n</Tabs>',
				true,
			),
		).toMatch(
			/^<div data-tabs=""><div data-tab="A"><p>one<\/p>\n<\/div>\n<div data-tab="B"><p>two<\/p>/u,
		);
	});

	test('one that is not known says its name and what it has', () => {
		expect(html('<Chart data={rows} wide>\n  text\n</Chart>', true)).toBe(
			'<div data-component=""><code>&lt;Chart data={rows} wide&gt;</code><p>text</p>\n</div>',
		);
		expect(html('a <Dot/> b', true)).toBe(
			'<p>a <span data-component=""><code>&lt;Dot&gt;</code></span> b</p>',
		);
	});

	test('its code is shown, and never run', () => {
		const page = html(
			"---\ntitle: Hi\n---\nimport A from './a'\nexport const version = '2.1'\n\n# {frontmatter.title} {version}\n\n{/* gone */}{1 + window.x}",
			true,
		);

		expect(page).toContain('<details data-module="">');
		expect(page).toContain('<h1>Hi 2.1</h1>');
		expect(page).not.toContain('gone');
		expect(page).toContain(
			'<code data-expression="">{1 + window.x}</code>',
		);
	});

	test('the tags of HTML are written the JSX way', () => {
		expect(
			html(
				'<div className="a" style={{ color: "red" }}>\n\ntext\n\n</div>',
				true,
			),
		).toBe('<div class="a"><p>text</p>\n</div>');
	});

	test('a brace is a brace in Markdown', () => {
		expect(html('a {b} <Chart x={1}/>')).toContain('a {b} ');
	});

	test('a tag that is not closed does not stop the page', () => {
		expect(html('<Tabs>\n\ntext', true)).toContain('<p>text</p>');
	});
});

describe('marking a task', () => {
	const text = '- [ ] a\n```\n- [ ] code\n```\n> 1. [x] b\r\n  - [ ] c\n';

	test('changes its box and nothing else', () => {
		expect(toggleTask(text, 1, 3)).toBe(text.replace('[x]', '[ ]'));
		expect(toggleTask(text, 2, 3)).toBe(text.replace('[ ] c\n', '[x] c\n'));
	});

	test('nothing is changed when it is not known which one it is', () => {
		expect(toggleTask(text, 0, 4)).toBeUndefined();
		expect(toggleTask(text, 3, 3)).toBeUndefined();
	});
});
