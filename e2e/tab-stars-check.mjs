#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the star of a tab and
 * the menu of the button of a new tab: with the tabs in the rail, at the side and on top.
 * The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/tab-stars-check.mjs [--shots <dir>]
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

const { origin } = new URL(process.env.VEKTORA_URL ?? 'http://localhost:1420');
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];

const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

/** Goes through all of it with the tabs in a place. */
const checkIn = async (layout) => {
	const page = await browser.newPage({
		viewport: { height: 780, width: 1240 },
	});
	const problems = [];

	page.setDefaultTimeout(8000);
	page.on('pageerror', (error) => problems.push(String(error)));
	page.on('console', (message) => {
		if (message.type() === 'error') problems.push(message.text());
	});

	const check = async (name, run) => {
		try {
			await run();
			expect(problems.length === 0, problems.splice(0).join(' / '));
			results.push({ name: `${layout}: ${name}`, ok: true });
		} catch (error) {
			results.push({
				error: String(error).split('\n').slice(0, 5).join(' / '),
				name: `${layout}: ${name}`,
				ok: false,
			});
			await page.keyboard.press('Escape');
		}
	};
	const shot = async (name) => {
		if (shots)
			await page.screenshot({
				path: join(shots, `${layout}-${name}.png`),
			});
	};
	const tab = (at) => page.getByRole('tab').nth(at);
	const item = (name) => page.getByRole('menuitem', { name });
	const plus = page.getByRole('button', { exact: true, name: 'New tab' });
	const stars = page
		.locator('[data-tab-id]')
		.getByRole('img', { exact: true, name: 'Favorite' });
	const waitStars = (count) =>
		page.waitForFunction(
			(count) =>
				document.querySelectorAll(
					'[data-tab-id] [role="img"][aria-label="Favorite"]',
				).length === count,
			count,
		);

	await page.goto(`${origin}/?tabs=${layout}`);
	await startTerminal(page);
	await plus.click();
	await plus.click();
	await page.waitForFunction(
		() => document.querySelectorAll('[role="tab"]').length === 3,
	);

	// a terminal that opens takes the keyboard, and a menu would close with it
	await page.waitForTimeout(600);

	await check('a tab gets its star from its menu', async () => {
		for (const at of [0, 1]) {
			await tab(at).click({ button: 'right' });
			await item(/^Favorite$/u).click();
			await waitStars(at + 1);
		}
		await page.mouse.move(700, 400);
		await page.waitForTimeout(400);
		await shot('stars');

		const [star, box] = await Promise.all([
			stars.first().boundingBox(),
			page.locator('[data-tab-id]').first().boundingBox(),
		]);

		expect(
			star.width > 6 &&
				star.x >= box.x - 3 &&
				star.x + star.width <= box.x + box.width &&
				star.y >= box.y - 3 &&
				star.y + star.height <= box.y + box.height + 1,
			`the star is at ${JSON.stringify(star)}, of ${JSON.stringify(box)}`,
		);
	});

	await check('the button of a new tab opens a menu by kinds', async () => {
		await plus.click({ button: 'right' });

		const names = await page
			.getByRole('menu')
			.first()
			.locator(':scope [aria-haspopup="menu"]')
			.allTextContents();

		expect(
			names.map((name) => name.trim()).join() ===
				'Terminal,Agents,Flows,New,Closed tabs,Favorites',
			`it offers ${names.join()}`,
		);
		await item('New').hover();
		await item('Python notebook').waitFor();
		await shot('menu');
		await item('Python notebook').click();
		await page.waitForFunction(
			() => document.querySelectorAll('[role="tab"]').length === 4,
		);
	});

	await check('a closed tab comes back with its star', async () => {
		await tab(1).click({ button: 'middle' });
		await waitStars(1);
		await plus.click({ button: 'right' });
		await item('Closed tabs').hover();
		await page
			.getByRole('menu', { name: 'Closed tabs' })
			.getByRole('menuitem')
			.first()
			.click();
		await waitStars(2);
	});

	await check('the ones with a star are gone to', async () => {
		await tab(2).click();
		await plus.click({ button: 'right' });
		await item('Favorites').hover();
		await shot('starred');
		await page
			.getByRole('menu', { name: 'Favorites' })
			.getByRole('menuitem')
			.first()
			.click();

		expect(
			(await tab(0).getAttribute('aria-selected')) === 'true',
			'it went nowhere',
		);
	});

	await check('a folded group keeps its favorites on show', async () => {
		const chip = page.locator('[data-group-id]');

		await tab(0).click({ button: 'right' });
		await item('New group').click();
		await page.locator('[data-rename]').fill('Work');
		await page.waitForTimeout(400);
		await page.keyboard.press('Enter');
		// the tabs slide to their places first
		await page.waitForTimeout(500);
		// its notebook goes with it
		await tab(1).click({ button: 'right' });
		await item(/^Group$/u).click();
		await item('Add to group: Work').click();
		await page.waitForTimeout(500);
		await tab(3).click();
		await chip.click();
		// one of the three has a star, and the other one is out of the group
		await page.waitForFunction(
			() => document.querySelectorAll('[role="tab"]').length === 2,
		);
		await waitStars(2);
		await page.mouse.move(700, 400);
		await page.waitForTimeout(400);
		await shot('folded');
		await tab(0).click();
		expect(
			(await chip.getAttribute('aria-expanded')) === 'false',
			'to go to a favorite unfolds the group',
		);
		await chip.click();
		await page.waitForFunction(
			() => document.querySelectorAll('[role="tab"]').length === 4,
		);
		await tab(0).click();
	});

	await check('every star is taken at once, and given back', async () => {
		await plus.click({ button: 'right' });
		await item('Favorites').hover();
		await item('Remove every favorite (2)').click();
		await waitStars(0);
		await page.getByRole('button', { name: 'Undo' }).click();
		await waitStars(2);
	});

	await check('the search takes the one of the current tab', async () => {
		await page.keyboard.press('Control+Shift+P');
		await page
			.getByRole('combobox', { name: 'Search' })
			.fill('Remove from favorites');
		await page.keyboard.press('Enter');
		await waitStars(1);
	});

	await check('with none, its submenu cannot be opened', async () => {
		await tab(3).click({ button: 'right' });
		await page.keyboard.press('Escape');
		await page.evaluate(() => undefined);
		await plus.click({ button: 'right' });
		await item('Favorites').hover();
		await item('Remove from favorites').click();
		await waitStars(0);
		await plus.click({ button: 'right' });

		expect(
			(await item('Favorites').getAttribute('aria-disabled')) ===
				'true' || (await item('Favorites').isDisabled()),
			'it can be opened',
		);
		await page.keyboard.press('Escape');
	});

	await page.close();
};

try {
	await Promise.all(['rail', 'side', 'top'].map(checkIn));
} finally {
	await browser.close();
}

console.log(JSON.stringify({ results }, null, 2));
process.exit(results.every(({ ok }) => ok) ? 0 : 1);
