#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the long lists of
 * agents: the quick menu shows a few of each kind and the rest when asked, and the
 * panel searches, filters and pages the harnesses. The core is imitated
 * (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/lists-check.mjs [--shots <dir>]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applySettings, goToSetting, leaveSettings } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const url = process.env.VEKTORA_URL ?? 'http://localhost:1420/?tabs=side';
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
			error: String(error).split('\n').slice(0, 6).join(' / '),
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
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const menu = page.getByRole('button', { name: 'Choose what to open' });
	const panel = page.getByRole('complementary', { name: 'Agents' });
	const section = panel.getByRole('region', { name: 'Harnesses' });
	const rows = section.getByRole('listitem');
	const board = page.getByRole('dialog', { name: 'Agents' });
	const items = board.locator('[data-board-item]');

	page.setDefaultTimeout(6000);
	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
	await page.goto(url, { waitUntil: 'networkidle' });
	await page.evaluate(() => document.fonts.ready);
	await page.getByRole('button', { exact: true, name: 'Settings' }).click();

	const settings = page.getByRole('dialog', { name: 'Settings' });

	await goToSetting(settings, 'agents');
	await settings.getByLabel('New folder', { exact: true }).fill('~/many');
	await settings.getByRole('button', { exact: true, name: 'Add' }).click();
	await applySettings(page);
	await settings.getByText('40 harnesses').waitFor();
	await leaveSettings(page);

	await check(
		'the quick menu shows five agents, and all if asked',
		async () => {
			await menu.click();

			const agents = page.getByRole('group', { name: 'Agents' });
			const count = () => agents.getByRole('menuitem').count();

			expect((await count()) === 6, `items: ${await count()}`);
			await shot('01-menu');
			await agents
				.getByRole('menuitem', { name: 'Show 35 more' })
				.click();
			expect((await count()) === 41, `all the items: ${await count()}`);

			const box = await page.getByRole('menu').boundingBox();

			expect(box.y >= 0, 'the menu goes out of the window');
			await shot('02-menu-whole');
			await agents.getByRole('menuitem', { name: 'Show less' }).click();
			expect((await count()) === 6, `items again: ${await count()}`);
			await page.keyboard.press('Escape');
		},
	);

	await check('the panel has the ones at hand, in one press', async () => {
		await page.getByRole('button', { exact: true, name: 'Agents' }).click();
		await rows.first().waitFor();
		expect((await rows.count()) === 6, `rows: ${await rows.count()}`);
		await shot('03-panel');

		const box = await section.boundingBox();
		const inner = await section.evaluate((node) => node.scrollWidth);

		expect(inner <= Math.ceil(box.width), `wide: ${inner} > ${box.width}`);
	});

	await check('the window has them all, and finds one', async () => {
		await section.getByRole('button', { name: 'See all (40)' }).click();
		await board.waitFor();
		expect((await items.count()) === 40, `listed: ${await items.count()}`);
		// what is written goes to the search, with nothing pressed before
		await page.keyboard.type('area 33');
		await page.waitForFunction(
			() => document.querySelectorAll('[data-board-item]').length === 1,
		);
		await board.getByRole('heading', { name: 'Area 33' }).waitFor();
		await shot('04-window');
		await board.getByLabel('Search harnesses').fill('area 3');
		// the arrows go through what was found, without leaving the search
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('ArrowDown');
		expect(
			(await items.nth(2).getAttribute('aria-current')) === 'true',
			'the arrows did not choose the third',
		);
		await board.getByLabel('Search harnesses').fill('');
	});

	await check('a command is run with its arguments', async () => {
		await items.filter({ hasText: 'Incidents' }).click();
		await board
			.getByRole('button', { name: /^\/harness-start/u })
			.first()
			.waitFor();
		await shot('05-commands');
	});

	await check('what it is asked starts it, and the row says so', async () => {
		await items.filter({ hasText: 'Reviews' }).click();
		await board.getByRole('button', { name: 'Pin Reviews' }).click();
		await board
			.getByRole('textbox', { name: 'What to ask Reviews' })
			.fill('look at the last change');
		await page.keyboard.press('Enter');
		await board.waitFor({ state: 'hidden' });
		await page.locator('[data-agent-bar]').waitFor();
		// pinned, it is the first of the ones at hand
		await rows.first().getByText('Reviews', { exact: true }).waitFor();
		await section.getByTitle('1 agent open').waitFor();
		await shot('06-open');
		await rows.first().getByText('Reviews', { exact: true }).click();
		await board.getByRole('heading', { name: 'Open agents' }).waitFor();
		await page.evaluate(() => {
			document.documentElement.dataset.theme = 'dark';
		});
		await shot('07-dark');
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
