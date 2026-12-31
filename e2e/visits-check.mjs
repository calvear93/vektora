#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), going back to what was
 * on show before and on again: with its two buttons, with the keys and with the buttons at
 * the side of the mouse, through a terminal, a file, Git and the HTTP client; a view that
 * is left stays open, a file that was closed opens again, and a right click tells the
 * places. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/visits-check.mjs [--shots <dir>]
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

const same = (found, wanted, what) =>
	expect(
		JSON.stringify(found) === JSON.stringify(wanted),
		`${what}: ${JSON.stringify(found)}, not ${JSON.stringify(wanted)}`,
	);
const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

try {
	const page = await browser.newPage({
		viewport: { height: 780, width: 1240 },
	});
	const shot = (name) =>
		shots
			? page.screenshot({ path: join(shots, `${name}.png`) })
			: undefined;

	page.setDefaultTimeout(5000);
	page.on('pageerror', (error) => problems.push(String(error)));
	await page.goto(url);
	await startTerminal(page);

	const back = page.locator('[data-visit="back"]');
	const forward = page.locator('[data-visit="forward"]');
	const view = (name) =>
		page.locator(`[data-open] [data-bar-half][data-view="${name}"]`);
	/** The tab on show, by what tells it: a file is another tab once it is closed. */
	const current = () =>
		page.evaluate(() => {
			const tab = document
				.querySelector('[role="tab"][aria-selected="true"]')
				?.closest('[data-tab-id]');

			return tab?.hasAttribute('data-nested')
				? tab.textContent
				: tab?.getAttribute('data-tab-id');
		});
	/** What has the keyboard: a view, or the current tab. */
	const here = async () => {
		await page.waitForTimeout(250);

		return (
			(await page.evaluate(() =>
				document.activeElement
					?.closest('[data-bar-half]')
					?.getAttribute('data-view'),
			)) ?? current()
		);
	};
	const terminal = await here();

	await check('with nowhere to go, both are off', async () => {
		expect(await back.isDisabled(), 'back is on');
		expect(await forward.isDisabled(), 'forward is on');
	});

	await check('Git is left open on the way back', async () => {
		await page.keyboard.press('Control+Shift+G');
		await view('git').waitFor();
		await back.click();
		same(await here(), terminal, 'back is at');
		expect(await view('git').isVisible(), 'Git was closed');
		await forward.click();
		same(await here(), 'git', 'on is at');
	});

	await check('a view that was closed opens again', async () => {
		await back.click();
		await page.keyboard.press('Control+Shift+G');
		await view('git').waitFor({ state: 'hidden' });
		await page.keyboard.press('Control+Alt+ArrowRight');
		await view('git').waitFor();
		same(await here(), 'git', 'on is at');
	});

	let file = '';

	await check('a file, and the keys', async () => {
		await page.keyboard.press('Control+Shift+E');
		await view('files').waitFor();
		await page
			.getByRole('treeitem', { name: /\.(?:json|md)$/u })
			.first()
			.dblclick();
		await page.waitForTimeout(400);
		file = await current();
		expect(file !== terminal && file !== 'files', `it is at ${file}`);
		// the list keeps the keyboard until the file is gone into
		await page.locator('[data-pane-frame] .cm-content').first().click();
		await page.keyboard.press('Control+Alt+ArrowLeft');
		same(await here(), 'files', 'back is at');
		await page.keyboard.press('Control+Alt+ArrowRight');
		await page.waitForTimeout(300);
		same(await current(), file, 'on is at');
		await shot('visits');
	});

	await check('a file that was closed opens again', async () => {
		await page.keyboard.press('Control+Shift+W');
		await page.waitForTimeout(300);
		expect((await current()) !== file, 'it was not closed');
		// what it was closed on took its place in the way
		await back.click();
		await page.waitForTimeout(300);
		same(await current(), file, 'it is at');
	});

	await check('the buttons at the side of the mouse', async () => {
		const press = (button) =>
			page.evaluate(
				(which) =>
					document.querySelector('[data-pane-frame]').dispatchEvent(
						new MouseEvent('mouseup', {
							bubbles: true,
							button: which,
							cancelable: true,
						}),
					),
				button,
			);
		const before = await here();

		await press(3);
		expect((await here()) !== before, 'it stayed');
		await press(4);
		same(await here(), before, 'on is at');
	});

	await check('a right click tells the places, and goes to one', async () => {
		await back.click({ button: 'right' });

		const menu = page.getByRole('menu').last();

		await menu.getByText('Git', { exact: true }).waitFor();
		await shot('visits-menu');
		await menu.getByText('Git', { exact: true }).click();
		same(await here(), 'git', 'it is at');
	});
} finally {
	await browser.close();
}

for (const { error, name, ok } of results)
	console.log(
		`${ok ? 'ok  ' : 'FAIL'} ${name}${error ? `\n     ${error}` : ''}`,
	);
for (const problem of problems) console.log(`page: ${problem}`);
process.exitCode =
	results.every(({ ok }) => ok) && problems.length === 0 ? 0 : 1;
