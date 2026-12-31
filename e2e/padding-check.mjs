#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that the room around
 * what a terminal writes follows the settings, and that the terminal is fitted again.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/padding-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applySettings, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const url = process.env.VEKTORA_URL ?? 'http://localhost:1420';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});
const page = await browser.newPage({
	viewport: { height: 820, width: 1280 },
});
let failure;

page.setDefaultTimeout(8000);

/** The room around the terminal, and how wide what it writes is. */
const measured = () =>
	page.evaluate(() => {
		const terminal = document.querySelector('[data-pane] .xterm');
		const style = getComputedStyle(
			terminal.closest('[class*="_terminal_"]'),
		);

		return {
			bottom: style.paddingBottom,
			left: style.paddingLeft,
			right: style.paddingRight,
			top: style.paddingTop,
			width: terminal.querySelector('.xterm-screen').clientWidth,
		};
	});

try {
	await page.goto(url);
	await startTerminal(page);
	await page.locator('[data-pane] .xterm-screen').first().waitFor();

	const before = await measured();

	expect(
		before.top === '8px' &&
			before.left === '12px' &&
			before.right === '4px',
		`the usual room is not the one of always: ${JSON.stringify(before)}`,
	);

	await page.getByRole('button', { exact: true, name: 'Settings' }).click();

	const settings = page.getByRole('dialog', { name: 'Settings' });

	await settings.getByRole('searchbox').fill('padding');
	await settings.getByText('Room around terminals').first().click();
	await settings
		.getByRole('slider', { name: 'Room around terminals' })
		.waitFor();
	if (shots) await page.screenshot({ path: join(shots, '01-setting.png') });

	const slider = settings.getByRole('slider', {
		name: 'Room around terminals',
	});

	await slider.focus();
	await page.keyboard.press('End');
	await applySettings(page);
	await page.waitForFunction(
		() =>
			getComputedStyle(
				document
					.querySelector('[data-pane] .xterm')
					.closest('[class*="_terminal_"]'),
			).paddingTop === '32px',
	);
	await page.keyboard.press('Escape');
	await page.keyboard.press('Escape');
	// the terminal is fitted to the room that is left
	await page.waitForFunction(
		(width) =>
			document.querySelector('[data-pane] .xterm .xterm-screen')
				.clientWidth < width,
		before.width,
	);

	const after = await measured();

	expect(
		after.left === '48px' &&
			after.right === '16px' &&
			after.bottom === '16px',
		`the room did not follow the settings: ${JSON.stringify(after)}`,
	);
	if (shots) await page.screenshot({ path: join(shots, '02-roomy.png') });
} catch (error) {
	failure = error;
	if (shots) await page.screenshot({ path: join(shots, 'failed.png') });
}

await browser.close();
console.log(
	JSON.stringify(
		{ error: failure ? String(failure) : undefined, ok: !failure },
		null,
		2,
	),
);
process.exit(failure ? 1 : 0);
