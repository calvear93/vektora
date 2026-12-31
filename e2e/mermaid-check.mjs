#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the canvas of a
 * Mermaid file: it is drawn, zoomed and dragged, what is wrong is said with its line while
 * the last drawing stays, it is saved as a picture, ELK is brought when it is asked for,
 * and an empty file offers something to start from. The core is imitated.
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/mermaid-check.mjs [--shots <dir>]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const url = process.env.VEKTORA_URL ?? 'http://localhost:1420';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];
const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 5).join(' / '),
			name,
			ok: false,
		});
	}
};
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

try {
	const page = await browser.newPage({
		viewport: { height: 780, width: 1240 },
	});

	page.on('pageerror', (error) => problems.push(String(error)));
	await page.goto(url);
	await startTerminal(page);

	const item = (name) => page.getByRole('treeitem', { exact: true, name });
	const canvas = page.getByLabel('Preview of intake.mmd');
	const drawing = canvas.locator('svg');
	const editor = page.locator('[data-code-viewer] .cm-content');
	const shot = (name) =>
		shots && page.screenshot({ path: join(shots, `${name}.png`) });
	const write = async (text) => {
		await editor.click();
		await page.keyboard.press('Control+A');
		await page.keyboard.press('Delete');
		await page.keyboard.insertText(text);
	};

	await page.keyboard.press('Control+Shift+E');
	await item('docs').click();
	await item('intake.mmd').dblclick();

	await check('it is drawn on its canvas, all of it on show', async () => {
		await drawing.getByText('Review').first().waitFor();

		const pane = await canvas.boundingBox();
		const box = await drawing.boundingBox();

		expect(
			box.x >= pane.x && box.x + box.width <= pane.x + pane.width + 1,
			'it does not fit',
		);
		expect(
			Math.abs(
				box.x - pane.x - (pane.x + pane.width - box.x - box.width),
			) < 4,
			'it is not in the middle',
		);
		await shot('mermaid');
	});

	await check('it is zoomed and dragged', async () => {
		const before = await drawing.boundingBox();

		await page.getByRole('button', { name: 'Zoom in' }).click();

		const large = await drawing.boundingBox();

		expect(large.width > before.width * 1.1, 'it is not larger');

		const pane = await canvas.boundingBox();

		await page.mouse.move(pane.x + 40, pane.y + 40);
		await page.mouse.down();
		await page.mouse.move(pane.x + 100, pane.y + 70, { steps: 4 });
		await page.mouse.up();

		const moved = await drawing.boundingBox();

		expect(Math.abs(moved.x - large.x - 60) < 2, 'it did not follow');
		await page.getByRole('button', { name: 'Show all of it' }).click();
	});

	await check('it is saved as a file, as both kinds', async () => {
		for (const name of ['Save as SVG…', 'Save as image…']) {
			await page
				.getByRole('button', { name: 'Take the diagram out' })
				.click();
			await page.getByRole('menuitem', { name }).click();
			await page.getByText('Saved', { exact: true }).last().waitFor();
		}
	});

	await check(
		'what is wrong is said with its line, and the last drawing stays',
		async () => {
			await page.getByRole('radio', { name: 'Split' }).check();
			await page
				.getByRole('button', { exact: true, name: 'Edit' })
				.click();
			await write('flowchart LR\n    a[One] --> b[Two]\n    b --[');
			await page.getByRole('alert').getByText('3:').waitFor();
			await drawing.getByText('Review').first().waitFor();
			await page.locator('.cm-lint-marker-error').waitFor();
			await shot('mermaid-wrong');
			await page.getByRole('button', { name: 'Go to the line' }).click();
			await page.keyboard.press('End');
			await page.keyboard.insertText('x] --> a');
		},
	);

	await check('ELK is brought when a text asks for it', async () => {
		await write(
			'---\nconfig:\n  layout: elk\n---\nflowchart LR\n    a[One] --> b[Two]\n    a --> c[Three]\n    b --> d[Four]\n    c --> d\n',
		);
		await drawing.getByText('Four').first().waitFor({ timeout: 20_000 });
		expect(
			(await page.getByRole('alert').count()) === 0,
			'something is wrong',
		);
		await shot('mermaid-elk');
	});

	await check('an empty file offers something to start from', async () => {
		await editor.click();
		await page.keyboard.press('Control+A');
		await page.keyboard.press('Delete');

		const starter = page.getByRole('button', { name: 'Sequence' });

		await starter.waitFor();
		await shot('mermaid-empty');
		await starter.click();
		await drawing.getByText('GET /items').first().waitFor();
		await shot('mermaid-sequence');
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
