// @vitest-environment jsdom
// the sanitizer needs a DOM that walks a document as a browser does: happy-dom does not
/* eslint-disable testing-library/no-node-access -- what is checked is the HTML the page is made of */
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { APP_TEXTS_EN } from '../../../i18n/en.ts';
import {
	MarkdownPreview,
	type MarkdownPreviewProps,
	renderMarkdown,
} from './MarkdownPreview.tsx';

const LABELS: MarkdownPreviewProps['labels'] = {
	...APP_TEXTS_EN.viewers.markdown,
	brokenImage: 'Image not found',
	preview: 'Preview',
};

const show = (text: string, props: Partial<MarkdownPreviewProps> = {}) => {
	const handlers = {
		onOpenExternal: vi.fn<(url: string) => void>(),
		onOpenFile: vi.fn<(path: string) => void>(),
		loadImage: vi.fn<(path: string) => Promise<string>>(() =>
			Promise.resolve('data:image/png;base64,AAAA'),
		),
	};
	const view = render(
		<MarkdownPreview
			basePath='C:\work\docs'
			labels={LABELS}
			text={text}
			{...handlers}
			{...props}
		/>,
	);

	return {
		...view,
		...handlers,
		page: screen.getByRole('article', { name: 'Preview' }),
	};
};

afterEach(cleanup);

describe('MarkdownPreview', () => {
	test('renders a table and a task list, the way GitHub writes them', () => {
		const { page } = show(
			[
				'# Plan',
				'',
				'| Phase | State |',
				'| ----- | ----- |',
				'| 4a    | doing |',
				'',
				'- [x] tree',
				'- [ ] windows',
				'',
				'~~old~~ https://example.com',
			].join('\n'),
		);
		const boxes = [...page.querySelectorAll('input')];

		expect(page.querySelector('h1')?.textContent).toBe('Plan');
		expect(
			[...page.querySelectorAll('th, td')].map(
				(cell) => cell.textContent,
			),
		).toStrictEqual(['Phase', 'State', '4a', 'doing']);
		expect(boxes.map((box) => box.checked)).toStrictEqual([true, false]);
		// nothing is told of a mark: they are only seen
		expect(boxes.every((box) => box.disabled)).toBe(true);
		expect(page.querySelector('del')?.textContent).toBe('old');
		// a bare address is a link
		expect(page.querySelector('a')?.getAttribute('href')).toBe(
			'https://example.com',
		);
	});

	test('nothing of the page can run or style the app', () => {
		const html = renderMarkdown(
			[
				'<script>window.pwned = true</script>',
				'<img src="x.png" onerror="window.pwned = true" alt="x">',
				'<p style="position:fixed" onclick="window.pwned = true">text</p>',
				'<iframe src="https://example.com"></iframe>',
				'<form action="https://example.com"><button>go</button></form>',
				'<style>body { display: none }</style>',
				'[run](javascript:alert(1))',
			].join('\n\n'),
		);

		expect(html).toContain('text');
		for (const gone of [
			'<script',
			'onerror',
			'onclick',
			'style',
			'<iframe',
			'<form',
			'<button',
			'javascript:',
			'pwned',
		])
			expect(html, gone).not.toContain(gone);
	});

	test('nothing of the page fetches a file of another machine', () => {
		const html = renderMarkdown(
			[
				'<video src="https://example.com/a.mp4" poster="https://example.com/p.png"></video>',
				'<audio src="https://example.com/a.mp3"></audio>',
				'<picture><source srcset="https://example.com/b.png"><img src="c.png" alt="c"></picture>',
				'<svg><image href="https://example.com/d.png"/></svg>',
				'<img src="e.png" usemap="#m" alt="e"><map name="m"><area href="https://example.com/away"></map>',
				'<table background="https://example.com/f.png"><tr><td>cell</td></tr></table>',
				'<input type="image" src="https://example.com/g.png">',
				'- [x] done',
			].join('\n\n'),
		);

		expect(html).toContain('cell');
		// the box of a task stays
		expect(html).toContain('type="checkbox"');
		for (const gone of [
			'example.com',
			'<video',
			'<audio',
			'<source',
			'<picture',
			'<svg',
			'<map',
			'<area',
			'usemap',
			'poster',
			'background',
			'type="image"',
		])
			expect(html, gone).not.toContain(gone);
	});

	test('a link to the web goes out through the app, not the web view', () => {
		const { onOpenExternal, onOpenFile } = show(
			'[site](https://example.com/docs)',
		);
		const click = new MouseEvent('click', {
			bubbles: true,
			cancelable: true,
		});

		screen.getByRole('link', { name: 'site' }).dispatchEvent(click);

		expect(click.defaultPrevented).toBe(true);
		expect(onOpenExternal).toHaveBeenCalledExactlyOnceWith(
			'https://example.com/docs',
		);
		expect(onOpenFile).not.toHaveBeenCalled();
	});

	test('a link to a file opens it, found from the folder of the page', () => {
		const { onOpenExternal, onOpenFile } = show(
			'[guide](../guide.md#setup) and [notes](notes/a%20b.md)',
		);

		fireEvent.click(screen.getByRole('link', { name: 'guide' }));
		fireEvent.click(screen.getByRole('link', { name: 'notes' }));

		expect(onOpenFile.mock.calls).toStrictEqual([
			['C:/work/guide.md'],
			['C:/work/docs/notes/a b.md'],
		]);
		expect(onOpenExternal).not.toHaveBeenCalled();
	});

	test('a link to a part of the page scrolls to it', () => {
		const { onOpenFile, page } = show(
			'[go](#getting-started)\n\n## Getting started\n\ntext',
		);
		const heading = page.querySelector('h2')!;
		const scroll = vi.fn<() => void>();

		heading.scrollIntoView = scroll;
		fireEvent.click(screen.getByRole('link', { name: 'go' }));

		expect(heading.id).toBe('getting-started');
		expect(scroll).toHaveBeenCalledTimes(1);
		expect(onOpenFile).not.toHaveBeenCalled();
	});

	test('a link that leads nowhere safe does nothing', () => {
		const { onOpenExternal, onOpenFile, page } = show(
			'<a href="//evil/share/x.md">share</a> <a href="ftp://x/y">ftp</a>',
		);

		for (const link of page.querySelectorAll('a')) fireEvent.click(link);

		expect(onOpenFile).not.toHaveBeenCalled();
		expect(onOpenExternal).not.toHaveBeenCalled();
	});

	test('a picture of the web is not asked for: its text stands for it', () => {
		const { loadImage, page } = show(
			'![the logo](https://example.com/logo.png) <img src="//example.com/t.gif" alt="tracker">',
		);

		expect(page.querySelector('img')).toBeNull();
		expect(page).toHaveTextContent(/the logo/);
		expect(page).toHaveTextContent(/tracker/);
		expect(page.innerHTML).not.toContain('example.com');
		expect(loadImage).not.toHaveBeenCalled();
	});

	test('a picture beside the page comes through the app', async () => {
		const { loadImage, page } = show('![shot](img/shot.png)');
		const image = page.querySelector('img')!;

		// no source until the app gives one: the web view fetches nothing itself
		expect(image).not.toHaveAttribute('src');
		expect(loadImage).toHaveBeenCalledExactlyOnceWith(
			'C:/work/docs/img/shot.png',
		);
		await waitFor(() =>
			expect(image).toHaveAttribute('src', 'data:image/png;base64,AAAA'),
		);
	});

	test('a picture that cannot be read says so', async () => {
		const { page } = show('![shot](gone.png)', {
			loadImage: () => Promise.reject(new Error('no such file')),
		});

		await waitFor(() =>
			expect(page).toHaveTextContent(/Image not found: shot/),
		);
		expect(page.querySelector('img')).toBeNull();
	});

	test('a block of code is coloured by the grammar it names', async () => {
		const { page } = show(
			'```ts\nconst a: number = 1;\n```\n\n```nothing\nx\n```',
		);
		const [code, plain] = page.querySelectorAll('pre > code');

		await waitFor(() =>
			expect(code.querySelector('.tok-keyword')?.textContent).toBe(
				'const',
			),
		);
		// what was coloured is still the same text
		expect(code).toHaveTextContent('const a: number = 1;');
		expect(plain.children).toHaveLength(0);
	});

	test('a new text is a new page', () => {
		const { page, rerender } = show('# One');

		rerender(
			<MarkdownPreview
				basePath='C:\work\docs'
				labels={LABELS}
				loadImage={() => Promise.resolve('')}
				onOpenExternal={() => undefined}
				onOpenFile={() => undefined}
				text='## Two words'
			/>,
		);

		expect(page.querySelector('h1')).toBeNull();
		expect(page.querySelector('h2')?.id).toBe('two-words');
	});
});
