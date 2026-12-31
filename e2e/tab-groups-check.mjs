#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what groups of tabs
 * and tabs are told by: the room there is to write the name of a group, its icon or its
 * letters, a colour by chance for each of its tabs, the card of a group with what its
 * tabs take, and the look that is kept for a folder. In the three places tabs can be.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/tab-groups-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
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
const url = process.env.VEKTORA_URL ?? 'http://localhost:1420/';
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

/** A window with three terminals, the tabs where it is said. */
const open = async (tabs, theme = 'dark') => {
	const context = await browser.newContext({
		viewport: { height: 780, width: 1280 },
	});

	await context.addInitScript((name) => {
		localStorage.setItem('ui.theme', name);
		localStorage.setItem('ui.locale', 'en-US');
	}, theme);

	const page = await context.newPage();

	page.setDefaultTimeout(5000);
	page.on('pageerror', (error) => problems.push(String(error)));
	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(entry.text());
	});
	await page.goto(`${url}?tabs=${tabs}`, { timeout: 30_000 });
	await startTerminal(page);
	for (let count = 2; count <= 3; count += 1) {
		await page.keyboard.press('Control+Shift+T');
		await page.waitForFunction(
			(wanted) =>
				document.querySelectorAll('[data-tab-id]').length === wanted,
			count,
		);
	}

	// the tabs slide to their places first, and a bar that moves closes its menus
	await page.waitForTimeout(500);

	return page;
};
/** An option of the menu that is open; its shortcut may be part of its name. */
const item = (page, name) =>
	page.getByRole('menuitem', {
		name: new RegExp(`^${name}(?:F2)?\\s*(?:F2)?$`, 'u'),
	});
const menuOf = async (page, place) => {
	await page.getByRole('tab').nth(place).click({ button: 'right' });
	await item(page, 'Rename').waitFor();
};
/** Puts the first two tabs in a group with a name. */
const group = async (page, name) => {
	await menuOf(page, 0);
	await item(page, 'New group').click();
	await page.locator('[data-rename]').fill(name);

	// the box of the group comes in
	await page.waitForTimeout(400);

	const width = await page
		.locator('[data-rename]')
		.evaluate((field) => field.getBoundingClientRect().width);

	await page.keyboard.press('Enter');
	// the tabs slide to their places first
	await page.waitForTimeout(500);
	await menuOf(page, 1);
	await item(page, 'Group').click();
	await page.getByRole('menuitem', { name: `Add to group: ${name}` }).click();

	return width;
};
const chip = (page) => page.locator('[data-group-id]');
const groupMenu = async (page) => {
	// the rail opens as the pointer comes to it
	await chip(page).hover();
	await page.waitForTimeout(350);
	await chip(page).click({ button: 'right' });
	await item(page, 'Rename group').waitFor();
};
const colors = (page) =>
	page
		.locator('[data-group-section] [data-tab-id]')
		.evaluateAll((tabs) =>
			tabs.map((tab) => tab.style.getPropertyValue('--tab-color')),
		);

const checks = {};

for (const place of ['top', 'side', 'rail'])
	checks[`${place}: a group has room for its name, an icon and letters`] =
		async (shot) => {
			const page = await open(place);
			const width = await group(page, 'Clinical integrations');

			// written in the box of the group, wherever the tabs are
			expect(width >= 200, `its field is ${width} wide`);
			await groupMenu(page);
			await item(page, 'Icon').click();
			await item(page, 'See all…').click();
			await page.getByRole('textbox', { name: 'Letters' }).fill('hl7x');
			await shot(page, `${place}-letters`);
			await page.getByRole('button', { name: 'Use this icon' }).click();
			await page.mouse.move(700, 600);
			await page.waitForTimeout(400);
			expect(
				(await chip(page).innerText()).includes('hl7'),
				`the letters are not on it: ${await chip(page).innerText()}`,
			);
			// and an icon of the kit in their place
			await groupMenu(page);
			await item(page, 'Icon').click();
			await page
				.getByRole('menuitemcheckbox', { name: 'database' })
				.click();
			await page.mouse.move(700, 600);
			await page.waitForTimeout(400);
			expect(
				(await chip(page).locator('svg').count()) === 2,
				'its icon is not on it',
			);
			await shot(page, `${place}-icon`);
			await page.context().close();
		};

checks['a colour by chance for each of its tabs, and back'] = async (shot) => {
	const page = await open('side', 'light');

	await group(page, 'Work');
	await groupMenu(page);
	await item(page, 'Random colors in its tabs').click();
	await page.waitForTimeout(200);

	const mixed = await colors(page);

	expect(
		mixed.every(Boolean) && new Set(mixed).size === 2,
		`the colours are ${mixed.join()}`,
	);
	await shot(page, 'mixed');
	await page.getByRole('button', { exact: true, name: 'Undo' }).click();
	await page.waitForTimeout(200);
	expect(
		(await colors(page)).every((color) => color === ''),
		'they did not go back',
	);
	await page.context().close();
};

checks['the card of a group tells of its tabs, and leads to them'] = async (
	shot,
) => {
	const page = await open('top');

	await group(page, 'Work');
	await page.mouse.move(700, 600);
	await chip(page).hover();

	const card = page.locator('[data-group-card]');

	await card.waitFor();
	await card.getByText('2 tabs').waitFor();
	expect((await card.getByRole('listitem').count()) === 2, 'one is missing');
	// what they take is measured while it is looked at
	await card.getByText('CPU').waitFor();
	await page.waitForTimeout(1500);
	await shot(page, 'card');
	await card.getByRole('button').first().click();
	expect(
		(await page.getByRole('tab').first().getAttribute('aria-selected')) ===
			'true',
		'it does not lead to the tab',
	);
	await page.context().close();
};

checks['set so, how a tab looks is kept by itself'] = async (shot) => {
	const page = await open('side');
	const looks = () =>
		page.evaluate(() => globalThis.__vektoraConfig().folderLooks);
	const rename = async (name) => {
		await page.getByRole('tab').first().dblclick();
		await page.locator('[data-rename]').fill(name);
		await page.keyboard.press('Enter');
		await page.waitForTimeout(600);
	};

	await page.getByRole('tab').first().click();
	await page.waitForTimeout(900);
	await rename('Before');
	expect((await looks()).length === 0, 'it was kept with nobody asking');

	await page.keyboard.press('Control+,');

	const settings = page.getByRole('dialog', { name: 'Settings' });

	await goToSetting(settings, 'tabs/layout');

	const toggle = settings.getByRole('switch', {
		name: /^Save the settings of tabs/u,
	});

	expect(!(await toggle.isChecked()), 'it comes turned on');
	await toggle.click();
	await toggle.scrollIntoViewIfNeeded();
	await shot(page, 'keep-look-setting');
	await leaveSettings(page);

	await rename('Api');
	await menuOf(page, 0);
	await item(page, 'Color').click();
	await page.getByRole('menuitemcheckbox', { name: 'Green' }).click();
	await page.waitForTimeout(600);

	const [look, ...rest] = await looks();

	expect(
		look?.name === 'Api' && look.color === 'green' && rest.length === 0,
		`kept ${JSON.stringify([look, ...rest])}`,
	);
	await menuOf(page, 0);
	expect(
		(await page
			.getByRole('menuitem', { name: /^(?:Keep|Update) the look/u })
			.count()) === 0,
		'it is still asked for by hand',
	);
	await shot(page, 'keep-look-menu');
	await page.getByRole('menuitem', { name: /^Forget the look/u }).click();
	await page.waitForTimeout(600);
	expect((await looks()).length === 0, 'it was not forgotten');
	await page.context().close();
};

checks['how a tab looks is kept for its folder, and forgotten'] = async (
	shot,
) => {
	const page = await open('side');

	await page.getByRole('tab').first().click();
	await page.waitForTimeout(900);
	await menuOf(page, 0);
	expect(
		await item(page, 'Keep the look for this folder').isDisabled(),
		'a tab with no look of its own can be kept',
	);
	await page.keyboard.press('Escape');
	await page.getByRole('tab').first().dblclick();
	await page.locator('[data-rename]').fill('Api');
	await page.keyboard.press('Enter');
	await menuOf(page, 0);
	await item(page, 'Icon').click();
	await item(page, 'See all…').click();
	await page.getByRole('textbox', { name: 'Letters' }).fill('Ap');
	await page.getByRole('button', { name: 'Use this icon' }).click();
	await menuOf(page, 0);
	await item(page, 'Keep the look for this folder').click();
	await page.waitForTimeout(400);

	// opened in that folder, by the menu of a tab that has none of it
	await menuOf(page, 0);
	await shot(page, 'folder-menu');
	await item(page, 'Update the look of the folder').waitFor();
	await page.keyboard.press('Escape');
	await page.keyboard.press('Control+,');

	const settings = page.getByRole('dialog', { name: 'Settings' });

	await goToSetting(settings, 'tabs/layout');

	const forget = settings.getByRole('button', {
		name: /^Forget the settings of/u,
	});

	await forget.scrollIntoViewIfNeeded();
	await shot(page, 'folder-settings');
	await forget.click();
	await forget.waitFor({ state: 'detached' });
	await page.context().close();
};

checks['the tab on show is seen whole in the smallest window'] = async (
	shot,
) => {
	const page = await open('top');

	await page.setViewportSize({ height: 430, width: 640 });
	await page.waitForTimeout(500);
	await shot(page, 'smallest');

	const isWhole = await page.evaluate(() => {
		const tab = document.querySelector('[data-tab-id][data-active]');
		const strip = document.querySelector('[role="tablist"]');
		const [own, all] = [tab, strip].map((one) =>
			one.getBoundingClientRect(),
		);

		return own.left >= all.left - 3 && own.right <= all.right + 3;
	});

	expect(isWhole, 'it is cut');
	await page.context().close();
};

const waiting = Object.entries(checks);

await Promise.all(
	Array.from({ length: 3 }, async () => {
		for (let next = waiting.shift(); next; next = waiting.shift()) {
			const [name, run] = next;
			let shown;
			const shot = async (page, file) => {
				shown = page;
				if (shots)
					await page.screenshot({ path: join(shots, `${file}.png`) });
			};

			try {
				await run(shot);
				results.push({ name, ok: true });
			} catch (error) {
				if (shown)
					await shot(shown, `failed-${results.length}`).catch(
						() => {},
					);
				results.push({
					error: String(error).split('\n').slice(0, 5).join(' '),
					name,
					ok: false,
				});
			}
		}
	}),
);
await browser.close();
console.log(JSON.stringify({ problems, results }, null, 2));
process.exit(problems.length > 0 || results.some(({ ok }) => !ok) ? 1 : 0);
