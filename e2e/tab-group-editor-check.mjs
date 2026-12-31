#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that a group is seen
 * before it is made by dragging a tab over another, that nothing is left of it when the
 * drag goes elsewhere, and what names and colours it once it is let go. In the three
 * places of the tabs. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/tab-group-editor-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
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
const base = process.env.VEKTORA_URL ?? 'http://localhost:1420';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};
const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

const run = async (place, colorScheme) => {
	const page = await browser.newPage({
		colorScheme,
		locale: 'en-US',
		viewport: { height: 780, width: 1240 },
	});
	const name = `${place}-${colorScheme}`;
	const tabs = page.getByRole('tab');
	const groups = page.locator('[role="tablist"] [data-group-section]');
	const editor = page.locator('[data-rename]');
	const shot = async (step) => {
		if (shots)
			await page.screenshot({ path: join(shots, `${name}-${step}.png`) });
	};
	const check = async (what, test) => {
		try {
			await test();
			results.push({ name: `${name}: ${what}`, ok: true });
		} catch (error) {
			await shot('failed').catch(() => undefined);
			await page.mouse.up().catch(() => undefined);
			results.push({
				error: String(error).split('\n').slice(0, 5).join(' / '),
				name: `${name}: ${what}`,
				ok: false,
			});
		}
	};
	const middle = async (locator) => {
		const box = await locator.boundingBox();

		return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	};
	/** Holds the first tab over the middle of the third. */
	const hold = async () => {
		const from = await middle(tabs.nth(0));
		const to = await middle(tabs.nth(2));

		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(to.x, to.y, { steps: 12 });
		await page.waitForTimeout(700);
	};

	page.setDefaultTimeout(6000);
	page.on('pageerror', ({ message }) => problems.push(`page: ${message}`));
	await page.goto(`${base}/?tabs=${place}`);
	await startTerminal(page);
	for (let count = 2; count <= 4; count++) {
		await page.getByRole('button', { exact: true, name: 'New tab' }).click();
		await tabs.nth(count - 1).waitFor();
	}
	await page.waitForTimeout(400);

	await check('held over a tab, the group is seen, and it is steady', async () => {
		await hold();
		expect((await groups.count()) === 1, 'it is not seen');
		await shot('1-preview');

		const seen = new Set();

		for (let tries = 0; tries < 12; tries++) {
			seen.add(
				(
					await page
						.locator('[role="tablist"]')
						.evaluate((list) =>
							[...list.querySelectorAll('[data-group-section]')]
								.map(
									(one) =>
										one.querySelectorAll('[data-tab-id]')
											.length,
								)
								.join(),
						)
				).toString(),
			);
			await page.waitForTimeout(40);
		}
		expect(seen.size === 1, `it goes on changing: ${[...seen].join(' | ')}`);
	});
	await check('taken elsewhere and left, nothing is changed', async () => {
		await page.keyboard.press('Escape');
		await page.mouse.up();
		await page.waitForTimeout(400);
		expect((await groups.count()) === 0, 'a group was made');
		expect((await editor.count()) === 0, 'it asks for a name');
		expect((await tabs.count()) === 4, 'a tab is missing');
	});
	await check('let go, it asks for its name, and takes a colour', async () => {
		await hold();
		await page.mouse.up();
		await editor.waitFor();
		await page.waitForTimeout(300);
		expect(
			await editor.evaluate((field) => field === document.activeElement),
			'the keyboard is not in the name',
		);

		// under the name of the group, or beside it: never over it
		const box = await editor.locator('xpath=ancestor::*[@role="dialog"]').boundingBox();
		const chip = await groups.first().getByRole('button').first().boundingBox();

		expect(
			box.y >= chip.y + chip.height || box.x >= chip.x + chip.width,
			'it covers the name of the group',
		);
		await page.keyboard.type('Ficha clínica');
		await page.getByRole('button', { exact: true, name: 'Green' }).click();
		await shot('2-editor');
		expect(
			await page
				.getByRole('button', { exact: true, name: 'Green' })
				.evaluate((one) => one.getAttribute('aria-pressed') === 'true'),
			'it did not take the colour',
		);
	});
	await check('a new tab in it, and out of the editor', async () => {
		await page.getByRole('button', { name: 'New tab in the group' }).click();
		await tabs.nth(4).waitFor();
		await editor.waitFor({ state: 'detached' });
		await page.mouse.move(700, 400);
		await page.waitForTimeout(500);
		expect(
			(await groups.first().locator('[data-tab-id]').count()) === 3,
			'it is not in the group',
		);
		await shot('3-group');
	});
	await page.close();
};

try {
	await Promise.all([run('top', 'dark'), run('side', 'light')]);
	await Promise.all([run('rail', 'dark'), run('top', 'light')]);
} finally {
	await browser.close();
}

const ok = problems.length === 0 && results.every((one) => one.ok);

console.log(JSON.stringify({ ok, problems, results }, null, 2));
process.exit(ok ? 0 : 1);
