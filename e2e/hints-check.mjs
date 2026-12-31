#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that a hint goes away:
 * after a menu or a dialog gives the keyboard back to its button, when what it is about is
 * gone or stops being usable, with any key, and when the pointer leaves for a page; and
 * that the rows of the tree of files do not cover each other while they are gone through.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/hints-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const check = async (name, run) => {
	try {
		results.push({ name, ok: true, ...(await run()) });
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 4).join(' '),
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
const context = await browser.newContext({
	viewport: { height: 820, width: 1360 },
});
const page = await context.newPage();

page.setDefaultTimeout(5000);
await page.goto(process.env.VEKTORA_URL ?? 'http://localhost:1420/', {
	waitUntil: 'load',
});
await page
	.getByRole('button', { name: /^New terminal/u })
	.first()
	.click();
await page.getByRole('tab').first().waitFor();
if (!(await page.getByRole('tree').isVisible()))
	await page.keyboard.press('Control+Shift+E');

const panel = page.getByRole('region', { name: 'Files' }).last();
const button = (name) => panel.getByRole('button', { exact: true, name });
const item = (name) =>
	page.getByRole('tree').getByRole('treeitem', { exact: true, name });
/** The hints that are drawn now. */
const hints = () =>
	page.evaluate(() =>
		// a hint, or the card a row of the files shows in its place
		[
			...document.querySelectorAll(
				'[data-arrow]:not([data-leaving]), [data-file-card]',
			),
		]
			// one that is on its way out is not there any more
			.filter((node) => !node.closest('[data-leaving]'))
			.filter((node) => node.checkVisibility())
			.map((node) => node.textContent),
	);
const none = async (when) => {
	await page.waitForTimeout(700);

	const left = await hints();

	expect(left.length === 0, `${when}, there is still: ${left.join(' | ')}`);
};
const away = () => page.mouse.move(700, 500);
const shot = async (name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};

try {
	await item('README.md').waitFor();

	await check('a hint shows when the pointer rests on a button', async () => {
		await button('New folder').hover();
		await page.waitForTimeout(600);
		expect((await hints()).includes('New folder'), 'there is none');
		await away();
		await none('with the pointer away');
	});
	await check('it does not come back when its menu is closed', async () => {
		await button('More options').click();
		await page.getByRole('menu').waitFor();
		await away();
		await page.keyboard.press('Escape');
		await none('after Escape');
		await button('More options').click();
		await page.mouse.click(700, 500);
		await none('after a press elsewhere');
		await button('More options').click();
		await page
			.getByRole('menuitemcheckbox', { name: 'Show hidden files' })
			.click();
		await away();
		await none('after choosing');
	});
	await check('nor when a dialog is closed', async () => {
		await button('New file').click();
		await page.getByRole('dialog').waitFor();
		await away();
		await page.keyboard.type('x');
		await page.keyboard.press('Escape');
		await none('after Escape');
		await shot('1-dialog');
	});
	await check('it goes with a button that stops being usable', async () => {
		await item('src').click({ button: 'right' });
		await page
			.getByRole('menuitem', { name: 'Go into the folder' })
			.click();
		await item('clinic').waitFor();
		await button('Back').hover();
		await page.waitForTimeout(600);
		await page.keyboard.press('Alt+ArrowLeft');
		await panel.getByRole('heading', { name: 'api' }).waitFor();
		await away();
		await none('with it off');
	});
	await check('the hint of a row goes with its row', async () => {
		if (!(await item('health.ts').isVisible())) {
			if (!(await item('api').isVisible())) await item('src').click();
			await item('api').click();
		}
		await away();
		await item('health.ts').hover();
		await page.waitForTimeout(1300);
		expect((await hints()).length === 1, 'the row has no hint');
		// something else closes its folder, with the pointer still
		await page.evaluate(() =>
			document
				.querySelector('[data-path$="src/api"][role="treeitem"]')
				.click(),
		);
		await item('health.ts').waitFor({ state: 'detached' });
		// what comes under the pointer may have one of its own
		await page.waitForTimeout(500);
		expect(
			!(await hints()).some((text) => text.includes('health')),
			'the hint of a row that is gone is still there',
		);
	});
	await check('any key takes it away', async () => {
		await away();
		await item('README.md').hover();
		await page.waitForTimeout(1300);
		await item('README.md').press('ArrowUp');
		await none('after an arrow');
	});
	await check(
		'going through the rows shows none until it rests',
		async () => {
			await away();
			await item('README.md').hover();
			await page.waitForTimeout(1300);
			for (const name of ['package.json', 'src', 'notes']) {
				await item(name).hover();
				await page.waitForTimeout(120);
				expect(
					(await hints()).length === 0,
					`one covers the rows at ${name}`,
				);
			}
		},
	);
	await check('the keyboard still has its hints', async () => {
		await away();
		await button('New file').focus();
		await page.keyboard.press('Tab');
		await page.waitForTimeout(200);
		expect((await hints()).length === 1, 'there is none');
		await shot('2-keyboard');
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok).length;

console.log(JSON.stringify({ failed, results }, null, 2));
process.exit(failed > 0 ? 1 : 0);
