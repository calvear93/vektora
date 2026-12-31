#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), how the explorer is
 * drawn: roomy or compact, with its buttons out of the way or always seen, and which of
 * them are at hand or behind its three dots, dragged from one place to the other. The
 * core is imitated.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/files-tools-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { checks } from './check.lib.mjs';
import {
	applySettings,
	leaveSettings,
	quickOpen,
	startTerminal,
} from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const panel = page.locator('section[aria-label="Files"]').last();
	const bar = panel.locator('[data-tool-bar]');
	const more = panel.locator('[data-tool-menu]');
	const settings = page.getByRole('dialog', { name: 'Settings' });
	const places = page.locator('[data-tool-places]');
	const kept = async () => {
		await applySettings(page);

		return page.evaluate(() => globalThis.__vektoraConfig());
	};
	const listOf = (place) =>
		places
			.locator(`[data-place="${place}"] [data-place-id]`)
			.evaluateAll((all) => all.map((one) => one.dataset.placeId));
	const inBar = () =>
		bar
			.locator('[data-tool]')
			.evaluateAll((all) => all.map((one) => one.dataset.tool));
	const same = (found, wanted, what) =>
		expect(
			JSON.stringify(found) === JSON.stringify(wanted),
			`${what}: ${JSON.stringify(found)}, not ${JSON.stringify(wanted)}`,
		);
	const boxOf = async (locator) => {
		const box = await locator.boundingBox();

		return { ...box, x: box.x + box.width / 2, y: box.y + box.height / 2 };
	};
	const drag = async (from, to) => {
		const start = await boxOf(from);
		const end = await boxOf(to);

		await page.mouse.move(start.x, start.y);
		await page.mouse.down();
		await page.mouse.move(end.x, end.y, { steps: 10 });
		await page.waitForTimeout(80);
	};
	const measure = async () => ({
		button: (await more.boundingBox()).height,
		icon: (
			await panel
				.locator('[role="treeitem"] > [data-size]')
				.first()
				.boundingBox()
		).height,
		row: (await panel.locator('[role="treeitem"]').first().boundingBox())
			.height,
	});
	const seen = () =>
		more.evaluate((node) => Number(getComputedStyle(node).opacity));
	const choose = async (row, option) => {
		await quickOpen(page, row);
		await settings
			.getByRole('radiogroup', { name: row })
			.locator('label', { hasText: new RegExp(`^${option}$`, 'u') })
			.click();
		await leaveSettings(page);
		await page.mouse.move(700, 400);
		await page.waitForTimeout(300);
	};

	await startTerminal(page);
	await page.locator('[data-rail] [data-tool="files"]').click();
	await panel.locator('[role="treeitem"]').first().waitFor();

	await check('it is roomy, and its buttons wait', async () => {
		await page.locator('.xterm-helper-textarea').first().focus();
		await page.mouse.move(700, 400);
		await page.waitForTimeout(300);
		same(await measure(), { button: 24, icon: 18, row: 29 }, 'it measures');
		expect((await seen()) === 0, 'its buttons are in sight');
		await shot('01-roomy');
		await panel.hover();
		await page.waitForTimeout(300);
		expect((await seen()) === 1, 'the pointer does not bring them');
		await shot('02-hover');
		await page.mouse.move(700, 400);
		await panel.locator('[role="treeitem"]').first().focus();
		await page.waitForTimeout(300);
		expect((await seen()) === 1, 'the keyboard does not bring them');
	});

	await check('a button dragged onto the dots goes behind them', async () => {
		await panel.hover();
		await drag(bar.locator('[data-tool="new-folder"]'), more);
		expect(
			await more.evaluate((node) => 'toolOver' in node.dataset),
			'the dots do not say they take it',
		);
		await page.mouse.up();
		await page.waitForTimeout(200);
		expect(!(await inBar()).includes('new-folder'), 'it is still at hand');
		same(
			(await kept()).window.toolOrders['files:menu'],
			['new-folder', 'hidden', 'repository'],
			'the menu kept is',
		);
		await more.click();
		await page.getByRole('menuitem', { name: 'New folder' }).waitFor();
		await shot('03-menu');
	});

	await check('from its window, one goes from list to list', async () => {
		await page
			.getByRole('menuitem', { name: 'Customize buttons…' })
			.click();
		await places.waitFor();
		await page.waitForTimeout(250);
		await drag(
			places.locator('[data-place-id="hidden"]'),
			places.locator('[data-place="bar"] [data-place-id]').first(),
		);
		await shot('04-dragging');
		await page.mouse.up();
		await page.waitForTimeout(350);
		expect((await listOf('bar')).includes('hidden'), 'it did not go');
		same(await listOf('menu'), ['new-folder', 'repository'], 'the menu is');
		expect((await inBar()).includes('hidden'), 'the bar does not have it');
		await shot('05-places');

		// called off, all is where it was
		const before = await listOf('bar');

		await drag(
			places.locator('[data-place-id="hidden"]'),
			places.locator('[data-place-id="repository"]'),
		);
		await page.keyboard.press('Escape');
		await page.mouse.up();
		await page.waitForTimeout(350);
		same(await listOf('bar'), before, 'called off, the bar is');
	});

	await check('the arrows move one, and it all goes back', async () => {
		await places.locator('[data-place-id="refresh"]').focus();
		await page.keyboard.press('ArrowRight');
		await page.waitForTimeout(250);
		expect((await listOf('menu')).includes('refresh'), 'it did not go');
		expect(
			await places
				.locator('[data-place-id="refresh"]')
				.evaluate((node) => node === document.activeElement),
			'it lost the keyboard',
		);
		await places
			.getByRole('button', { name: 'Restore the original order' })
			.click();
		await page.waitForTimeout(250);
		same(await listOf('menu'), ['hidden', 'repository'], 'the menu is');
		await page.keyboard.press('Escape');
		await places.waitFor({ state: 'detached' });
	});

	await check('the settings make it compact, and leave them on', async () => {
		await choose('Height of the rows', 'Compact');
		await choose('Buttons of the explorer', 'Always visible');
		same(await measure(), { button: 22, icon: 16, row: 22 }, 'it measures');
		expect((await seen()) === 1, 'its buttons are out of sight');
		await shot('06-compact');
		await quickOpen(page, 'Buttons at the top of the explorer');
		await settings.locator('[data-tool-places]').waitFor();
		await page.waitForTimeout(400);
		await shot('07-settings');
	});
});
