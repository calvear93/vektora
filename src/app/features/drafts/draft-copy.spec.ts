// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { copyDraft, draftHtml, draftText } from './draft-copy.ts';
import { type DraftKind } from './drafts.model.ts';

const of = (markdown: string, kind: DraftKind = 'quote') => ({
	id: 'a',
	kind,
	markdown,
	title: '',
});

const MAIL = [
	'Hi **Ana**,',
	'',
	'The window is on *Thursday*:',
	'',
	'1. We stop',
	'2. We start',
	'   - with [the plan](https://example.com/plan)',
	'',
	'Regards,',
	'Cris',
].join('\n');

test('a draft is pasted with its format', () => {
	const html = draftHtml(of(MAIL));

	expect(html).toContain('<strong>Ana</strong>');
	expect(html).toContain('<a href="https://example.com/plan">the plan</a>');
	// each line of the signature stays in its own
	expect(html).toMatch(/Regards,<br>\s*Cris/u);
});

test('a draft is pasted as text with its lists and its lines', () => {
	expect(draftText(of(MAIL))).toBe(
		[
			'Hi Ana,',
			'',
			'The window is on Thursday:',
			'',
			'1. We stop',
			'2. We start',
			'   - with the plan (https://example.com/plan)',
			'',
			'Regards,',
			'Cris',
		].join('\n'),
	);
});

test('a table has the lines a mail draws, and is text by columns', () => {
	const table = of('| a | b |\n|---|---|\n| 1 | **2** |', 'table');

	expect(draftHtml(table)).toMatch(/<td style="border:1px solid/u);
	expect(draftText(table)).toBe('a\tb\n1\t2');
});

test('nothing that runs or is fetched is pasted', () => {
	const html = draftHtml(
		of(
			'<script>x()</script><img src="https://a/b.png" onerror="x()">\n\n[a](javascript:x()) <b onclick="x()">c</b>',
		),
	);

	expect(html).not.toMatch(/img|onclick|onerror|script/u);
	expect(html).toContain('<b>c</b>');
});

test('a code is copied as it is', () => {
	expect(draftHtml(of('a <b>\n  **c**', 'code'))).toContain(
		'a &lt;b&gt;\n  **c**</pre>',
	);
	expect(draftText(of('a\n  **c**', 'code'))).toBe('a\n  **c**');
});

test('both the format and the text go to the clipboard', async () => {
	const write = vi.fn<(items: unknown[]) => Promise<void>>(() =>
		Promise.resolve(),
	);
	const writeText = vi.fn<(text: string) => Promise<void>>(() =>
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
	vi.stubGlobal('navigator', { clipboard: { write, writeText } });

	await copyDraft(of('**a**'), 'format');
	await copyDraft(of('**a**'), 'text');
	await copyDraft(of('**a**'), 'markdown');

	const [item] = write.mock.calls[0]![0] as [{ parts: object }];

	expect(Object.keys(item.parts)).toEqual(['text/html', 'text/plain']);
	expect(writeText.mock.calls).toEqual([['a'], ['**a**']]);
	vi.unstubAllGlobals();
});
