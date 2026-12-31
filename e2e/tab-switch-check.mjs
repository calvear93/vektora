#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the keys that go
 * from a tab to another: Alt with a number goes to that tab, Alt with an arrow to the
 * one beside it, and the switcher (Ctrl+Tab held) shows the tabs, the last used first,
 * and goes to the one chosen when Ctrl is let go. The core is imitated
 * (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/tab-switch-check.mjs [--shots <dir>]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { goToSetting, leaveSettings, startTerminal } from './start.lib.mjs';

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

	const tabs = page.getByRole('tab');
	/** Which of the tabs is on show, from 1. */
	const shown = async () =>
		(await tabs.evaluateAll((all) =>
			all.findIndex((one) => one.closest('[data-active]') !== null),
		)) + 1;
	const switcher = page.locator('[data-tab-switcher]');
	const chosen = () =>
		switcher
			.locator('[role="option"][data-chosen]')
			.getAttribute('data-switch-tab');

	// three tabs: the third is on show, after the second, after the first
	await page.keyboard.press('Control+Shift+T');
	await tabs.nth(1).waitFor();
	await page.keyboard.press('Control+Shift+T');
	await tabs.nth(2).waitFor();
	await page.waitForTimeout(400);

	await check(
		'Alt with a number goes to that tab, nine to the last',
		async () => {
			await page.keyboard.press('Alt+1');
			expect(
				(await shown()) === 1,
				`the tab on show is ${await shown()}`,
			);
			await page.keyboard.press('Alt+9');
			expect(
				(await shown()) === 3,
				`the tab on show is ${await shown()}`,
			);
			await page.keyboard.press('Alt+2');
			expect(
				(await shown()) === 2,
				`the tab on show is ${await shown()}`,
			);
		},
	);

	await check('Alt with an arrow goes to the tab beside it', async () => {
		await page.keyboard.press('Alt+ArrowDown');
		expect((await shown()) === 3, `the tab on show is ${await shown()}`);
		await page.keyboard.press('Alt+ArrowUp');
		expect((await shown()) === 2, `the tab on show is ${await shown()}`);
	});

	await check('a short Ctrl+Tab is the tab used before', async () => {
		// on 2, having been on 3 right before
		await page.keyboard.press('Control+Tab');
		expect((await shown()) === 3, `the tab on show is ${await shown()}`);
		await page.keyboard.press('Control+Tab');
		expect((await shown()) === 2, `the tab on show is ${await shown()}`);
		expect((await switcher.count()) === 0, 'the switcher stays open');
	});

	await check(
		'held, it shows the tabs with what is in them, and goes on to the next',
		async () => {
			await page.keyboard.down('Control');
			await page.keyboard.press('Tab');
			await switcher.waitFor();

			const cards = switcher.locator('[role="option"]');

			expect((await cards.count()) === 3, 'not every tab is there');

			const second = await chosen();

			await page.keyboard.press('Tab');

			const third = await chosen();

			expect(second !== third, 'another press chose nothing else');
			if (shots)
				await page.screenshot({ path: join(shots, 'switcher.png') });
			// backwards, with Shift
			await page.keyboard.press('Shift+Tab');
			expect((await chosen()) === second, 'Shift did not go back');
			await page.keyboard.press('Tab');
			await page.keyboard.up('Control');
			await switcher.waitFor({ state: 'detached' });
			// the third in use: the first tab, never gone back to since
			expect(
				(await shown()) === 1,
				`the tab on show is ${await shown()}`,
			);
		},
	);

	await check(
		'it has four designs, chosen in the settings: tiles until then',
		async () => {
			const switcherOf = async (name) => {
				await page.keyboard.press('Control+,');

				const settings = page.getByRole('dialog', { name: 'Settings' });

				await goToSetting(settings, 'tabs/switcher');
				await settings
					.getByRole('radiogroup', { exact: true, name: 'Design' })
					.getByRole('radio', { exact: true, name })
					.click();
				await leaveSettings(page);
				await page.keyboard.down('Control');
				await page.keyboard.press('Tab');
				await switcher.waitFor();

				const look = await switcher.getAttribute('data-look');
				const seen = {
					look,
					names: await switcher
						.locator('[role="option"]')
						.first()
						.innerText(),
					said: await switcher.innerText(),
				};

				if (shots)
					await page.screenshot({
						path: join(shots, `switcher-${look}.png`),
					});
				await page.keyboard.press('Escape');
				await page.keyboard.up('Control');
				await switcher.waitFor({ state: 'detached' });

				return seen;
			};

			expect((await switcherOf('List')).look === 'list', 'no list');

			const icons = await switcherOf('Icons');

			expect(
				icons.look === 'icons' &&
					icons.names.trim() === '' &&
					icons.said.includes('PowerShell'),
				`icons: ${JSON.stringify(icons)}`,
			);
			expect(
				(await switcherOf('With a preview')).said.includes(
					'Browser preview',
				),
				'the one chosen is not seen beside the list',
			);
			expect((await switcherOf('Tiles')).look === 'tiles', 'no tiles');
		},
	);

	await check('Escape leaves the tab that was on show', async () => {
		await page.keyboard.down('Control');
		await page.keyboard.press('Tab');
		await switcher.waitFor();
		await page.keyboard.press('Escape');
		await switcher.waitFor({ state: 'detached' });
		await page.keyboard.up('Control');
		expect((await shown()) === 1, `the tab on show is ${await shown()}`);
	});

	await check(
		'closing the tab on show goes to the one used before it',
		async () => {
			// on 1, used after 2: closing it shows 2, not its neighbour only by chance
			await page.keyboard.press('Alt+3');
			await page.keyboard.press('Alt+1');
			await page.keyboard.press('Control+Shift+W');
			await tabs.nth(2).waitFor({ state: 'detached' });
			// the tabs left are the old second and third: the third was used last
			expect(
				(await shown()) === 2,
				`the tab on show is ${await shown()}`,
			);
		},
	);
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
