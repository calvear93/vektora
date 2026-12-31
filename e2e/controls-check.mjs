#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the controls that
 * are always at hand: the zoom of the interface in the status bar, the button of the
 * files beside the tabs, the closed tabs that can be opened again, and the densities.
 * The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL='http://localhost:1437/?tabs=side' node e2e/controls-check.mjs [--shots <dir>]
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

const url = process.env.VEKTORA_URL ?? 'http://localhost:1420/?tabs=side';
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

/** A page of its own, with what is done over and over in it. */
const open = async (name, storage = {}) => {
	const context = await browser.newContext({
		locale: 'en-US',
		viewport: { height: 780, width: 1240 },
	});
	const page = await context.newPage();
	const tabs = page.getByRole('tab');

	page.setDefaultTimeout(6000);
	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
	await page.addInitScript((entries) => {
		for (const [key, value] of entries)
			if (localStorage.getItem(key) === null)
				localStorage.setItem(key, value);
	}, Object.entries(storage));

	const start = async () => {
		await page.goto(url, { timeout: 30_000, waitUntil: 'networkidle' });
		await page.getByRole('button', { name: /^New terminal/u }).click();
		await tabs.first().waitFor();
	};
	const quick = async (text) => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
		await page.keyboard.press('Enter');
		await page.locator('[data-omnisearch]').waitFor({ state: 'detached' });
	};
	const shot = async (step) => {
		if (shots)
			await page.screenshot({ path: join(shots, `${name}-${step}.png`) });
	};
	const check = async (what, run) => {
		try {
			await run();
			results.push({ name: `${name}: ${what}`, ok: true });
		} catch (error) {
			await shot('failed').catch(() => undefined);
			results.push({
				error: String(error).split('\n').slice(0, 6).join(' / '),
				name: `${name}: ${what}`,
				ok: false,
			});
		}
	};
	const count = (total) =>
		page.waitForFunction(
			(wanted) =>
				document.querySelectorAll('[role="tab"]').length === wanted,
			total,
		);

	await start();

	return { check, count, page, quick, shot, start, tabs };
};

const zoom = async () => {
	const { check, page, shot } = await open('zoom');
	const bar = page.locator('footer');
	const less = bar.getByRole('button', { name: 'Interface: smaller' });
	const more = bar.getByRole('button', { name: 'Interface: larger' });
	const value = bar.getByRole('button', { name: /^Zoom/u });
	const says = (text) =>
		value.filter({ hasText: new RegExp(`^${text}\\s?%$`, 'u') }).waitFor();

	await check('a step larger, two smaller', async () => {
		await says(100);
		await more.click();
		await says(110);
		await less.click();
		await less.click();
		await says(90);
	});

	await check('it stops at its limits', async () => {
		for (let step = 0; step < 20 && (await less.isEnabled()); step++)
			await less.click();

		expect(await less.isDisabled(), 'it never stops getting smaller');

		for (let step = 0; step < 40 && (await more.isEnabled()); step++)
			await more.click();

		expect(await more.isDisabled(), 'it never stops getting larger');

		// this preview only draws larger: its window does not get smaller, as the one
		// of the app does, and a panel would open out of it
		for (let step = 0; step < 9; step++) await less.click();
	});

	await check('its panel has both zooms, and puts each back', async () => {
		await value.click();

		const panel = page.getByRole('dialog');
		const both = panel.getByRole('group', { name: 'Interface' });
		const content = panel.getByRole('group', { name: 'Content' });

		await both.getByRole('button', { name: 'Reset' }).click();
		await says(100);
		await content.getByRole('button', { name: 'Content: larger' }).click();
		await content.getByText(/110\s?%/u).waitFor();
		await shot('panel');
		await content.getByRole('button', { name: 'Reset' }).click();
		await content.getByText(/100\s?%/u).waitFor();
		await says(100);
		await page.keyboard.press('Escape');
		await panel.waitFor({ state: 'detached' });
	});

	await check(
		'a title is a hint of the app, in the colours of its theme',
		async () => {
			const place = page.locator('footer [title]').first();
			const said = await place.getAttribute('title');
			const hint = page.locator(
				'[data-title-hint]:not([data-leaving]) > span',
			);
			const light = (color) => {
				const [red, green, blue] = color.match(/[\d.]+/gu).map(Number);
				const most = Math.max(red, green, blue);

				return color.startsWith('color(') ? most : most / 255;
			};

			await place.hover();
			await hint.waitFor();
			expect((await hint.innerText()) === said, 'it says something else');

			const ground = await hint.evaluate(
				(node) => getComputedStyle(node).backgroundColor,
			);
			const isDark =
				(await page.locator('html').getAttribute('data-theme')) ===
				'dark';

			expect(
				isDark ? light(ground) < 0.15 : light(ground) > 0.9,
				`its ground is ${ground}`,
			);
			await shot('tooltip');
			await page.mouse.move(400, 300);
			await hint.waitFor({ state: 'detached' });
			expect(
				(await page
					.locator('footer [title]')
					.first()
					.getAttribute('title')) === said,
				'the title was not given back',
			);
		},
	);
};

const files = async () => {
	const { check, page, quick, shot } = await open('files');
	const button = page.locator('[data-files-button]');
	// closed, a bar keeps its view without showing it
	const tree = page.locator('[data-open] [role="tree"]');
	const pressed = (value) =>
		page.waitForFunction(
			(wanted) =>
				document
					.querySelector('[data-files-button]')
					?.getAttribute('aria-pressed') === wanted,
			String(value),
		);
	const toggles = async () => {
		const wasShown = (await button.getAttribute('aria-pressed')) === 'true';

		await button.click();
		await pressed(!wasShown);
		// it says something only if the files come and go with it
		await tree.waitFor({ state: wasShown ? 'detached' : 'attached' });
		await button.click();
		await pressed(wasShown);
	};

	await check('beside the tabs at the side', toggles);
	await check('with the tabs narrow', async () => {
		await page.getByRole('button', { name: 'Show icons only' }).click();
		// out of sight, its name still tells it from the others
		await page
			.getByRole('tab', { name: /PowerShell|pwsh/u })
			.first()
			.waitFor();
		await toggles();
		await shot('narrow');
	});
	await check('beside the tabs at the top', async () => {
		await quick('tabs at the top');
		await toggles();
		await shot('top');
	});
	await check('with the files in the right bar', async () => {
		await quick('move files to the right');
		await toggles();
	});
	await check('another view of the same bar is not the files', async () => {
		if ((await button.getAttribute('aria-pressed')) !== 'true')
			await button.click();

		await pressed(true);
		await page
			.getByRole('button', { exact: true, name: 'Agents' })
			.first()
			.click();
		await pressed(false);
		await button.click();
		await pressed(true);
	});
};

const history = async () => {
	const { check, count, page, quick, shot, start, tabs } =
		await open('history');
	const button = page.getByRole('button', { name: /^Closed tabs/u });
	const typing = () =>
		page.waitForFunction(() =>
			document.activeElement?.closest('[data-pane-frame]'),
		);
	const close = async (index) => {
		await tabs.nth(index).click({ button: 'middle' });
	};

	await check('with nothing closed, it says so', async () => {
		await button.click();
		await page.getByText('The tabs you close show up here.').waitFor();
		await page.keyboard.press('Escape');
	});

	await check('a tab comes back as it was', async () => {
		await page
			.getByRole('button', { exact: true, name: 'New tab' })
			.click();
		await count(2);
		await quick('split the terminal');
		await tabs.nth(1).dblclick();
		await page.locator('[data-rename]').waitFor();
		await page.keyboard.type('server');
		await page.keyboard.press('Enter');
		await tabs.nth(1).click({ button: 'right' });
		await page
			.getByRole('menuitem', { exact: true, name: 'Color' })
			.click();
		await page.getByRole('menuitemcheckbox', { name: 'Green' }).click();
		await page.locator('[data-tab-id][data-color="green"]').waitFor();
		await close(1);
		await count(1);
		await button.click();
		await page.getByRole('menuitem', { name: /server/u }).waitFor();
		await shot('menu');
		await page.getByRole('menuitem', { name: /server/u }).click();
		await count(2);
		await page.locator('[data-tab-id][data-color="green"]').waitFor();
		expect(
			(await page.locator('[data-pane-frame]:visible').count()) === 2,
			'its two panes did not come back',
		);
		await typing();
		await page.waitForTimeout(300);
		await button.click();
		await page.getByText('The tabs you close show up here.').waitFor();
		await page.keyboard.press('Escape');
	});

	await check('the keys and the search open the last one', async () => {
		await close(1);
		await count(1);
		await page.keyboard.press('Control+Shift+U');
		await count(2);
		await close(1);
		await count(1);
		await quick('reopen the last');
		await count(2);
		await tabs.filter({ hasText: 'server' }).waitFor();
	});

	await check('it is there the next time, until it is cleared', async () => {
		await close(1);
		await count(1);
		await start();
		await button.click();
		await page.getByRole('menuitem', { name: /server/u }).waitFor();
		await page.getByRole('menuitem', { name: 'Clear the history' }).click();
		await button.click();
		await page.getByText('The tabs you close show up here.').waitFor();
	});
};

const density = async () => {
	const { check, page, quick, shot, start } = await open('density');
	const root = page.locator('html');
	const heights = () =>
		page.evaluate(() =>
			Object.fromEntries(
				[
					['bar', 'header'],
					['close', '[data-tab-id] button:not([role="tab"])'],
					['files', '[data-files-button]'],
					['status', 'footer button'],
					['tab', '[data-tab-id]'],
				].map(([name, selector]) => [
					name,
					// a tab that is coming in is still growing
					Math.round(
						document.querySelector(selector).getBoundingClientRect()
							.height,
					),
				]),
			),
		);

	// the first tab comes in growing
	await page.waitForTimeout(500);

	const normal = await heights();

	await check('touch is chosen by command, and is larger', async () => {
		await quick('density touch');
		await page.locator('html[data-density="touch"]').waitFor();
		await page.waitForTimeout(300);

		const touch = await heights();

		for (const [name, height] of Object.entries(touch))
			expect(
				height >= 40 && height > normal[name],
				`${name} is ${height}, and was ${normal[name]}`,
			);
	});

	await check('what waits for the pointer is there without it', async () => {
		await page
			.getByRole('button', { exact: true, name: 'New tab' })
			.click();
		await page.mouse.move(700, 500);
		await page.waitForTimeout(300);

		const seen = await page
			.locator('[data-tab-id] button:not([role="tab"])')
			.evaluateAll((all) =>
				all.map((one) => getComputedStyle(one).opacity),
			);

		expect(
			seen.length === 2 && seen.every((opacity) => opacity === '1'),
			`the buttons that close a tab: ${seen.join(' ')}`,
		);
	});

	await check('nothing goes past the edge of its bar', async () => {
		const outside = () =>
			page.evaluate(() =>
				[...document.querySelectorAll('header, footer, aside, nav')]
					.flatMap((bar) =>
						[...bar.querySelectorAll('button')].map((button) => ({
							bar: bar.getBoundingClientRect(),
							box: button.getBoundingClientRect(),
							name:
								button.getAttribute('aria-label') ??
								button.textContent,
						})),
					)
					.filter(
						({ bar, box }) =>
							// a closed bar keeps its view without showing it
							bar.width > 1 &&
							box.width > 0 &&
							box.right > bar.right + 0.5,
					)
					.map(({ name }) => name),
			);

		expect(
			(await outside()).length === 0,
			`at the side: ${(await outside()).join(', ')}`,
		);
		await shot('touch-side');
		await quick('tabs at the top');
		await page.waitForTimeout(300);
		expect(
			(await outside()).length === 0,
			`at the top: ${(await outside()).join(', ')}`,
		);
		await shot('touch-top');
	});

	await check('it is kept, and the normal one is as it was', async () => {
		await start();
		expect(
			(await root.getAttribute('data-density')) === 'touch',
			'the density was forgotten',
		);
		await quick('density normal');
		await page.waitForTimeout(300);

		const now = JSON.stringify(await heights());

		expect(
			now === JSON.stringify(normal),
			`${JSON.stringify(normal)} is now ${now}`,
		);
	});
};

try {
	await Promise.all([zoom(), files(), history(), density()]);
} catch (error) {
	problems.push(
		`setup: ${String(error).split('\n').slice(0, 4).join(' / ')}`,
	);
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(JSON.stringify({ problems, results }, null, 2));
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
