#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the views at the
 * foot of the rail of icons: a right click anywhere on them offers which ones show, to
 * fold them into one button, how the rail opens and where the tabs are; a view that is
 * hidden is gone from the rail, and folded they are offered in a menu. The core is
 * imitated (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/rail-views-check.mjs [--shots <dir>]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applySettings, leaveSettings, startTerminal } from './start.lib.mjs';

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

	const tools = page.locator('[data-rail] [data-tool-bar]');
	const tool = (name) => tools.getByRole('button', { exact: true, name });
	const menu = page.getByRole('menu').last();
	const item = (name) => menu.getByText(name, { exact: true });
	const kept = async () => {
		await applySettings(page);
		await page.waitForTimeout(350);

		return (await page.evaluate(() => globalThis.__vektoraConfig())).window;
	};
	/** Opens the menu of the foot of the rail, on its empty part. */
	const ask = async () => {
		const box = await tools.boundingBox();

		await page.mouse.click(box.x + box.width / 2, box.y + 3, {
			button: 'right',
		});
		await menu.waitFor();
	};

	await check('a right click offers which views show', async () => {
		await tool('HTTP').waitFor();
		await ask();
		if (shots)
			await page.screenshot({ path: join(shots, 'rail-menu.png') });
		await item('HTTP').click();
		await tool('HTTP').waitFor({ state: 'detached' });
		expect(
			(await kept()).rail.hidden.join() === 'http',
			'what is hidden is not kept',
		);
		// the rest stay, and the settings last
		await tool('Files').waitFor();
		await tool('Settings').waitFor();
	});

	await check(
		'a view that is hidden still opens from the search',
		async () => {
			await page.keyboard.press('Control+Shift+H');
			await page.locator('[data-open] [data-view="http"]').waitFor();
			await page.keyboard.press('Control+Shift+H');
		},
	);

	await check('folded, they are one button that offers them', async () => {
		await ask();
		await item('Fold the views into one button').click();
		await tool('Views').waitFor();
		expect((await tool('Files').count()) === 0, 'they are still there');
		await tool('Settings').waitFor();
		await tool('Views').click();
		await menu.waitFor();
		expect((await item('HTTP').count()) === 0, 'a hidden one is offered');
		// the count on the button is of one of them: its row says of which
		const badge = page
			.getByRole('menuitemcheckbox', { name: /^Git/u })
			.locator('[data-in-menu]');

		expect(
			(await badge.innerText()) ===
				(await tools
					.locator('[data-rail-views] [aria-hidden]')
					.last()
					.innerText()),
			'the row of Git does not say what waits in it',
		);
		expect(
			(await menu.locator('[data-in-menu]').count()) === 1,
			'a view with nothing waiting has a count',
		);
		if (shots)
			await page.screenshot({ path: join(shots, 'rail-folded.png') });
		await item('Files').click();
		await page.locator('[data-open] [data-view="files"]').waitFor();
		await tool('Views').click();
		await item('Show every view again').click();
		await tool('Files').waitFor();
		expect((await kept()).rail.collapsed === false, 'it stays folded');
	});

	await check(
		'on a view, the menu moves it too, and opens the settings',
		async () => {
			await tools
				.getByRole('button', { name: /^Git/u })
				.click({ button: 'right' });
			await menu.waitFor();
			await item('Move Git to').waitFor();
			await item('Configure the bar…').click();

			const settings = page.getByRole('dialog', { name: 'Settings' });

			await settings
				.locator('[data-section="tabs"][aria-selected="true"]')
				.waitFor();
			await leaveSettings(page);
		},
	);

	await check('put away, they come out over the tabs', async () => {
		const views = tools.locator('[data-tool="files"]');
		const handle = tool('Views');
		const settings = tool('Settings');
		const away = () => page.mouse.move(700, 300);
		const isOut = async () =>
			(await handle.getAttribute('aria-expanded')) === 'true';
		const waitOut = (out) =>
			page.waitForFunction(
				(out) =>
					document
						.querySelector('[data-tool-bar] > [aria-expanded]')
						.getAttribute('aria-expanded') === String(out),
				out,
			);
		const place = () => page.getByRole('tab').first().boundingBox();

		await ask();
		await item('Hide the views, and show them under the pointer').click();
		await handle.waitFor();
		expect((await kept()).rail.autoHide === true, 'it is not kept');
		await away();
		await waitOut(false);
		await page.waitForTimeout(500);
		expect(!(await views.isVisible()), 'the views are still there');
		if (shots)
			await page.screenshot({ path: join(shots, 'rail-away.png') });

		const before = await place();

		await settings.hover();
		await waitOut(true);
		await views.waitFor();
		await page.waitForTimeout(500);
		if (shots) await page.screenshot({ path: join(shots, 'rail-out.png') });

		const box = await views.boundingBox();

		expect(
			box.y + box.height <= (await handle.boundingBox()).y,
			'they are not over the settings',
		);
		expect((await place()).y === before.y, 'the tabs moved');

		// up to one of them, and with its menu open they stay
		await views.hover();
		await page.waitForTimeout(500);
		expect(await isOut(), 'they went away with the pointer on them');
		await views.click({ button: 'right' });
		await menu.waitFor();
		await away();
		await page.waitForTimeout(700);
		expect(await isOut(), 'they went away with a menu open');
		await page.keyboard.press('Escape');
		await waitOut(false);

		await handle.hover();
		await waitOut(true);
		// the files are on show: a press puts them away
		await views.click();
		await page
			.locator('[data-open] [data-view="files"]')
			.waitFor({ state: 'hidden' });
		await away();
		await waitOut(false);

		// with the keyboard: there, and Escape puts them away
		await page
			.getByRole('button', { exact: true, name: 'New tab' })
			.focus();
		for (let left = 6; left > 0 && !(await isOut()); left -= 1) {
			await page.keyboard.press('Tab');
			await page.waitForTimeout(80);
		}
		expect(await isOut(), 'the keyboard does not take them out');
		await page.keyboard.press('Tab');
		expect(
			await page.evaluate(() =>
				document.activeElement.hasAttribute('data-tool'),
			),
			'the keyboard does not get to a view',
		);
		await page.keyboard.press('Escape');
		await waitOut(false);

		// one or the other
		await ask();
		await item('Fold the views into one button').click();

		const { rail } = await kept();

		expect(rail.collapsed && !rail.autoHide, 'both are on');
		await tool('Views').click();
		await item('Show every view again').click();
		await tool('Files').waitFor();
	});

	await check(
		'how the rail opens and where the tabs are, from there',
		async () => {
			await ask();
			await item('Open the bar under the pointer').click();
			expect((await kept()).railHover === false, 'it still opens');
			await ask();
			await item('Tabs').hover();
			await page
				.getByRole('menu')
				.last()
				.getByText('Along the top')
				.click();
			expect((await kept()).tabs === 'top', 'the tabs did not move');
			await page.locator('header [role="tablist"]').waitFor();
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
