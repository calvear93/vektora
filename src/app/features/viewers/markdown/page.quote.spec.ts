import { afterEach, describe, expect, test, vi } from 'vitest';
import { copyQuotes } from './page.quote.ts';

const LABELS = { copied: 'Copied', copy: 'Copy' };
const page = (html: string) => {
	const root = document.createElement('article');

	root.innerHTML = html;
	document.body.append(root);

	return root;
};

describe('the quotes of a page', () => {
	afterEach(() => {
		document.body.replaceChildren();
		vi.unstubAllGlobals();
	});

	/** What the clipboard is given, by its type. */
	const copied = async (html: string) => {
		const write = vi.fn<(items: unknown[]) => Promise<void>>(() =>
			Promise.resolve(),
		);

		vi.stubGlobal(
			'ClipboardItem',
			class {
				readonly parts: Record<string, Blob>;
				constructor(parts: Record<string, Blob>) {
					this.parts = parts;
				}
			},
		);
		vi.stubGlobal('navigator', { clipboard: { write } });

		const root = page(html);

		copyQuotes(root, LABELS);

		const button = root.querySelector<HTMLButtonElement>(
			'blockquote > button[data-quote-copy]',
		);

		expect(button?.textContent).toBe('Copy');
		button?.click();
		await vi.waitFor(() => expect(button?.textContent).toBe('Copied'));

		const [item] = write.mock.calls[0]![0] as [
			{ parts: Record<string, Blob> },
		];

		return {
			html: await item.parts['text/html']!.text(),
			text: await item.parts['text/plain']!.text(),
		};
	};

	test('each has a button that copies it whole, and not the button', async () => {
		const { html, text } = await copied(
			'<p>For Maca:</p><blockquote><p>Hello, Maca.</p><p>You were right.</p></blockquote>',
		);

		expect(text).toBe('Hello, Maca.\n\nYou were right.');
		expect(html).toContain('<p>You were right.</p>');
		expect(html).not.toContain('Copy');
	});

	test('its lists keep their numbers, and its words their format', async () => {
		const { html, text } = await copied(
			'<blockquote>\n<p>About <strong>your</strong> questions:</p>\n<ol>\n<li>Core <span class="x">asks</span>.</li>\n<li>Not kept:<ul><li>one</li></ul></li>\n</ol>\n<p>First line<br>\nsecond line</p>\n</blockquote>',
		);

		expect(text).toBe(
			'About your questions:\n\n1. Core asks.\n2. Not kept:\n   - one\n\nFirst line\nsecond line',
		);
		expect(html).toContain('<strong>your</strong>');
		expect(html).toContain('<ol>');
	});

	test('one inside another has no button of its own', () => {
		const root = page(
			'<blockquote><p>Outer</p><blockquote><p>Inner</p></blockquote></blockquote>',
		);

		copyQuotes(root, LABELS);

		expect(root.querySelectorAll('button[data-quote-copy]')).toHaveLength(1);
	});
});
