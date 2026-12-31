#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that a terminal
 * takes the keyboard whichever way its tab is chosen: what is typed right after, with
 * no click on the terminal, has to reach the one on show. With the tabs at the side
 * and on top. And the icons of the tabs, by the settings that draw them.
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/tab-focus-check.mjs [--shots <dir>]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { goToSetting, leaveSettings } from './start.lib.mjs';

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
	const context = await browser.newContext({
		locale: 'en-US',
		viewport: { height: 780, width: 1240 },
	});
	const page = await context.newPage();
	const tabs = page.getByRole('tab');
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	let count = 0;

	page.setDefaultTimeout(6000);
	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	/** Types with no click on the terminal: the one on show has to get it. */
	const types = async (delay = 60) => {
		const word = `word${++count}z`;

		await page.waitForTimeout(delay);
		await page.keyboard.type(word);

		const said = await page
			.waitForFunction(
				(text) => {
					const shown = [...document.querySelectorAll('[data-pane]')]
						.filter((pane) => pane.checkVisibility())
						.map((pane) => pane.dataset.pane);
					const got = Object.entries(globalThis.__vektoraTerminals())
						.filter(([, screen]) =>
							// a long line goes on in the next row
							screen.replaceAll('\n', '').includes(text),
						)
						.map(([id]) => id);

					return got.length > 0 && { got, shown };
				},
				word,
				{ timeout: 2000 },
			)
			.catch(async () => {
				const has = await page.evaluate(() =>
					document.activeElement?.outerHTML.slice(0, 160),
				);

				throw new Error(`nothing got the keys: ${has} has them`);
			});
		const { got, shown } = await said.jsonValue();

		expect(shown.includes(got[0]), 'a terminal out of sight got the keys');
	};
	const newTab = async () => {
		const before = await tabs.count();

		await page
			.getByRole('button', { exact: true, name: 'New tab' })
			.click();
		await tabs.nth(before).waitFor();
	};
	const run = async (text) => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
		await page.keyboard.press('Enter');
	};

	await page.goto(url, { timeout: 30_000, waitUntil: 'networkidle' });
	await page.evaluate(() => document.fonts.ready);
	for (let i = 0; i < 3; i++) await newTab();

	const ways = async (where) => {
		await check(`${where}: a click on a tab`, async () => {
			for (const index of [0, 2, 1]) {
				await tabs.nth(index).click();
				await types();
			}
		});
		await check(`${where}: a click on the current tab`, async () => {
			await tabs.nth(1).click();
			await types();
		});
		await check(`${where}: a slow click, that shows its card`, async () => {
			await tabs.nth(0).hover();
			await page.waitForTimeout(900);
			await page.mouse.down();
			await page.waitForTimeout(250);
			await page.mouse.up();
			await types(900);
		});
		await check(`${where}: a click that slips a little`, async () => {
			const box = await tabs.nth(2).boundingBox();
			const [x, y] = [box.x + 30, box.y + box.height / 2];

			await page.mouse.move(x, y);
			await page.mouse.down();
			await page.mouse.move(x + 8, y + 2, { steps: 4 });
			await page.mouse.up();
			await types(400);
			expect(
				(await tabs.nth(2).getAttribute('aria-selected')) === 'true',
				'the tab was not chosen',
			);
		});
		await check(
			`${where}: from a field that had the keyboard`,
			async () => {
				await page
					.getByRole('button', { name: 'Search or run a command' })
					.click();
				await page.getByRole('combobox', { name: 'Search' }).waitFor();
				await page.keyboard.press('Escape');
				await types(300);
				await tabs.nth(0).click();
				await types();
			},
		);
		await check(`${where}: after its menu`, async () => {
			await tabs.nth(1).click({ button: 'right' });
			await page.getByRole('menu').waitFor();
			await page.keyboard.press('Escape');
			await types(300);
			await tabs.nth(1).click();
			await types();
		});
		await check(`${where}: with the keys that go around them`, async () => {
			await page.keyboard.press('Control+Tab');
			await types();
		});
		await check(`${where}: the one left when another closes`, async () => {
			await newTab();
			await tabs.nth(3).hover();
			await page
				.getByRole('button', { name: /^Close/u })
				.and(page.locator('[data-tab-id] *'))
				.last()
				.click();
			await page.waitForFunction(
				() => document.querySelectorAll('[role="tab"]').length === 3,
			);
			await types(200);
		});
	};

	await check('the search is in the middle of the window', async () => {
		for (const width of [1240, 900, 1700]) {
			await page.setViewportSize({ height: 780, width });

			const box = await page
				.getByRole('button', { name: 'Search or run a command' })
				.boundingBox();
			const off = box.x + box.width / 2 - width / 2;

			expect(Math.abs(off) <= 1, `at ${width} it is ${off} px off`);
		}
		await page.setViewportSize({ height: 780, width: 1240 });
	});
	await check('closing a tab that is not the one on show', async () => {
		await newTab();
		await tabs.nth(1).click();
		await page.locator('[data-tab-id]').nth(3).hover();
		await page
			.locator('[data-tab-id]')
			.nth(3)
			.locator('button')
			.last()
			.click();
		await page.waitForFunction(
			() => document.querySelectorAll('[role="tab"]').length === 3,
		);
		await types(200);
	});
	await ways('at the side');

	const icons = () =>
		page
			.locator('[data-tab-id] [role="tab"] > :first-child')
			.evaluateAll((all) => all.map((icon) => icon.checkVisibility()));

	await check('terminals have no icon in their tabs', async () => {
		expect(!(await icons()).includes(true), 'an icon shows');
		await shot('side');
		await page
			.getByRole('button', { name: 'Show icons only' })
			.first()
			.click();
		await page.locator('[data-narrow]').first().waitFor();
		expect(!(await icons()).includes(false), 'a narrow rail lost them');
		await shot('narrow');
		await page.getByRole('button', { name: 'Show names' }).first().click();
	});

	await run('Settings: Tabs');
	await goToSetting(page, 'tabs/icons');

	const settings = page.getByRole('dialog', { name: 'Settings' });

	await check('and have it when it is asked for', async () => {
		await settings
			.getByRole('switch', { name: 'Icon of terminals' })
			.click();
		await goToSetting(settings, 'tabs/layout');
		await settings
			.getByRole('radio', { name: 'Top' })
			.check({ force: true });
		await shot('settings');
		await leaveSettings(page);
		expect(!(await icons()).includes(false), 'an icon does not show');
		await types(300);
	});

	await ways('on top');
	await shot('top');
	expect(problems.length === 0, problems.join('\n'));
} catch (error) {
	results.push({ error: String(error), name: 'the page', ok: false });
} finally {
	await browser.close();
}

console.log(JSON.stringify({ problems, results }, null, 2));
if (results.some(({ ok }) => !ok)) process.exit(1);
