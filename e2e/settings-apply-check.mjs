#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that the settings are
 * written once they are applied: a change is told in the queue and the app stays as it is, one «Apply»
 * saves what is of the app, of its look and of Claude Code, «Discard» puts it all back,
 * closing with something left asks, one change is taken back alone, and a long queue scrolls. The pinned
 * harnesses are put in order there too. The core is imitated
 * (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/settings-apply-check.mjs [--shots <dir>]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { goToSetting, startTerminal } from './start.lib.mjs';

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
		colorScheme: 'dark',
		locale: 'en-US',
		viewport: { height: 780, width: 1240 },
	});

	page.setDefaultTimeout(8000);
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
	page.on('console', (message) => {
		if (message.type() === 'error')
			problems.push(`console: ${message.text()}`);
	});

	const shot = async (name) => {
		if (!shots) return;

		await page.waitForTimeout(350);
		await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const settings = page.getByRole('dialog', { name: 'Settings' });
	const button = (name) =>
		settings.getByRole('button', { exact: true, name });
	const kept = () => page.evaluate(() => globalThis.__vektoraConfig());
	const stored = (key) =>
		page.evaluate((name) => localStorage.getItem(name), key);
	const root = (name) =>
		page.evaluate(
			(attribute) => document.documentElement.getAttribute(attribute),
			name,
		);
	const open = async () => {
		await page.keyboard.press('Control+,');
		await settings.waitFor();
	};
	const saver = () =>
		settings.getByRole('switch', { name: 'Break long' });

	await page.goto(url);
	await startTerminal(page);
	await open();

	await check('with nothing changed there is nothing to apply', async () => {
		expect(await button('Apply').isDisabled(), 'it can be applied');
		expect((await button('Discard').count()) === 0, 'it can be discarded');
		await shot('01-nothing');
	});

	await check('a change waits, and is done with «Apply»', async () => {
		await goToSetting(settings, 'editor/view');

		const before = (await kept()).editor.wrap;

		await saver().setChecked(!before);
		await goToSetting(settings, 'appearance/theme');
		await settings.getByText('Light', { exact: true }).first().click();
		expect((await root('data-theme')) === 'dark', 'the app changed already');
		expect(
			await settings.getByRole('radio', { name: 'Light' }).isChecked(),
			'its control does not show it',
		);
		await goToSetting(settings, 'claude/options');
		await settings
			.getByRole('combobox', { name: 'Model' })
			.selectOption({ label: 'As Claude decides' });
		// another category does not lose it
		await goToSetting(settings, 'appearance/theme');

		expect((await kept()).editor.wrap === before, 'it was saved already');
		expect((await stored('ui.theme')) !== 'light', 'the theme was kept');
		await button('3 changes not applied').click();

		const queue = settings.getByRole('region', {
			name: '3 changes not applied',
		});

		await queue.getByText('Model', { exact: true }).waitFor();
		// told as the control says them
		await queue.getByText('Light', { exact: true }).waitFor();
		await settings.getByTitle(/^1 not applied$/u).first().waitFor();
		await shot('02-pending');
		await button('Apply').click();
		await button('3 changes not applied').waitFor({ state: 'detached' });

		expect((await kept()).editor.wrap === !before, 'it was not saved');
		expect((await stored('ui.theme')) === 'light', 'the theme is not kept');
		expect((await root('data-theme')) === 'light', 'the app did not change');
		await button('Applied').waitFor();
		await shot('02-applied');
		await button('Apply').waitFor();
		expect(await button('Apply').isDisabled(), 'something is left');
		await goToSetting(settings, 'claude/options');
		expect(
			(await settings
				.getByRole('combobox', { name: 'Model' })
				.inputValue()) === '',
			'Claude has the one before',
		);
	});

	await check('«Discard» puts it all back', async () => {
		await goToSetting(settings, 'editor/view');

		const before = await saver().isChecked();

		await saver().setChecked(!before);
		await goToSetting(settings, 'appearance/theme');
		await settings.getByText('Dark', { exact: true }).first().click();
		await button('2 changes not applied').waitFor();
		await button('Discard').click();
		await button('Discard').waitFor({ state: 'detached' });
		expect((await root('data-theme')) === 'light', 'the theme stays');
		await goToSetting(settings, 'editor/view');
		expect((await saver().isChecked()) === before, 'the option stays');
	});

	await check('one is taken back, and the others wait', async () => {
		await goToSetting(settings, 'editor/view');

		const before = await saver().isChecked();

		await saver().setChecked(!before);
		await settings
			.getByText(`Not applied · now: ${before ? 'Yes' : 'No'}`)
			.first()
			.waitFor();
		await goToSetting(settings, 'appearance/theme');
		await settings.getByText('Dark', { exact: true }).first().click();
		await button('2 changes not applied').waitFor();

		const queue = settings.getByRole('region', { name: /not applied$/u });

		if ((await queue.count()) === 0)
			await button('2 changes not applied').click();
		await queue
			.getByRole('button', { name: 'Undo the change to Break long' })
			.click();
		await button('1 change not applied').waitFor();
		await goToSetting(settings, 'editor/view');
		expect((await saver().isChecked()) === before, 'it was not undone');
		await button('Discard').click();
	});

	await check('a long queue scrolls, in a low window too', async () => {
		await page.setViewportSize({ height: 520, width: 1000 });
		await goToSetting(settings, 'editor/view');

		// from the last one: the ones before may show or hide others
		const switches = settings.getByRole('tabpanel').last().getByRole('switch');

		for (let at = (await switches.count()) - 1; at >= 0; at -= 1)
			if (await switches.nth(at).isEnabled())
				await switches.nth(at).press('Space');

		const queue = settings.getByRole('region', { name: /not applied$/u });

		if ((await queue.count()) === 0)
			await settings
				.getByRole('button', { name: /changes not applied$/u })
				.click();
		await shot('02-long');

		const [inside, outside, foot] = await Promise.all([
			queue.evaluate((node) => node.scrollHeight),
			queue.evaluate((node) => node.clientHeight),
			button('Apply').boundingBox(),
		]);

		expect(inside > outside + 20, 'there is nothing to scroll');
		expect(foot.y + foot.height < 520, 'the button is out of the window');
		await page.mouse.move(500, foot.y - 60);
		await page.mouse.wheel(0, 400);
		await page.waitForTimeout(400);
		expect(
			(await queue.evaluate((node) => node.scrollTop)) > 0,
			'it does not scroll',
		);
		await button('Discard').click();
		await page.setViewportSize({ height: 780, width: 1240 });
	});

	await check('Ctrl+S applies, also what is still in a field', async () => {
		await goToSetting(settings, 'agents/folders');

		const field = settings.getByRole('textbox', { name: 'Scaffold' });

		await field.fill('~/base');
		await page.keyboard.press('Control+s');
		await page.waitForFunction(
			() => globalThis.__vektoraConfig().scaffoldPath === '~/base',
		);
	});

	await check('closing with something left asks what to do', async () => {
		await goToSetting(settings, 'editor/view');

		const before = (await kept()).editor.wrap;
		const ask = page.getByRole('alertdialog', {
			name: 'Some changes are not applied',
		});

		await saver().setChecked(!before);
		await page.keyboard.press('Escape');
		await ask.waitFor();
		await shot('03-leaving');
		await ask.getByRole('button', { name: 'Keep editing' }).click();
		await ask.waitFor({ state: 'detached' });
		expect(await settings.isVisible(), 'they closed');
		await button('Close').click();
		await ask.getByRole('button', { name: 'Discard' }).click();
		await settings.waitFor({ state: 'hidden' });
		expect((await kept()).editor.wrap === before, 'it was saved');
		await open();
		await goToSetting(settings, 'editor/view');
		expect((await saver().isChecked()) === before, 'it is still seen');
		await saver().setChecked(!before);
		await page.keyboard.press('Escape');
		await ask.getByRole('button', { name: 'Apply and close' }).click();
		await settings.waitFor({ state: 'hidden' });
		expect((await kept()).editor.wrap === !before, 'it was not saved');
	});

	await check('a folder of harnesses waits with the rest', async () => {
		await open();
		await goToSetting(settings, 'editor/view');
		await saver().setChecked(!(await saver().isChecked()));

		const { wrap } = (await kept()).editor;

		await goToSetting(settings, 'agents/folders');
		await settings
			.getByLabel('New folder', { exact: true })
			.fill('~/harnesses');
		await button('Add').click();
		await button('Remove ~/harnesses').waitFor();

		const now = await kept();

		expect(
			!now.harnessRoots.some(({ path }) => path === '~/harnesses'),
			'the folder is saved already',
		);
		expect(now.editor.wrap === wrap, 'so is the other');
		await button('2 changes not applied').waitFor();
		await button('Apply').click();
		await button('Applied').waitFor();
		expect(
			(await kept()).harnessRoots.some(
				({ path }) => path === '~/harnesses',
			),
			'the folder is not saved',
		);
	});

	await check('the pinned harnesses are put in order', async () => {
		const pins = settings.getByRole('button', { name: /^Pin /u });

		await pins.first().waitFor();
		expect((await pins.count()) > 1, 'there are not two harnesses');

		const grips = settings.locator('[data-sort-handle]');

		expect((await grips.count()) === 0, 'there are grips with no pins');
		await pins.nth(0).click();
		await grips.first().waitFor();
		// the pinned ones are in both lists: the last one is of the folder
		await pins.last().click();
		await grips.nth(1).waitFor();

		const order = () =>
			settings
				.locator('[data-sort-id]')
				.evaluateAll((items) =>
					items.map(({ dataset }) => dataset.sortId),
				);
		const before = await order();

		await grips.first().press('ArrowDown');
		await page.waitForTimeout(300);
		expect(
			(await order()).join() === before.toReversed().join(),
			'the keyboard does not move it',
		);

		const from = await grips.first().boundingBox();
		const to = await grips.nth(1).boundingBox();

		await page.mouse.move(from.x + 8, from.y + 8);
		await page.mouse.down();
		await page.mouse.move(to.x + 8, to.y + 14, { steps: 8 });
		await shot('04-order');
		await page.mouse.up();
		await page.waitForTimeout(500);
		expect((await order()).join() === before.join(), 'it is not dragged');
		expect(
			(await kept()).pinnedHarnesses.length === 0,
			'the pins are saved already',
		);
		await button('Apply').click();
		await page.waitForFunction(
			(ids) =>
				globalThis.__vektoraConfig().pinnedHarnesses.join() === ids,
			before.join(),
		);
		await shot('05-ordered');
	});
} finally {
	await browser.close();
}

results.push({
	name: 'nothing is wrong in the console',
	error: problems.join(' / '),
	ok: problems.length === 0,
});
console.log(JSON.stringify(results, null, 2));
process.exitCode = results.every(({ ok }) => ok) ? 0 : 1;
