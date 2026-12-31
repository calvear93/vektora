#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the tools a person
 * writes for their agents: each is off until its code and what it may do are seen and
 * approved, one that could send files says so, a harness gets only what is turned on for
 * it, and one is tried and answers.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/tools-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applySettings, goToSetting, leaveSettings } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const url = process.env.VEKTORA_URL ?? 'http://localhost:1420';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];
const problems = [];
const results = [];

if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});
const page = await browser.newPage({
	colorScheme: 'dark',
	viewport: { height: 860, width: 1240 },
});

page.setDefaultTimeout(6000);
page.on('pageerror', (error) => problems.push(String(error)));
page.on('console', (message) => {
	if (message.type() === 'error') problems.push(message.text());
});

const shot = async (name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};
const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		await shot(`failed-${results.length}`);
		results.push({
			error: String(error).split('\n').slice(0, 4).join(' '),
			name,
			ok: false,
		});
	}
};
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};
const row = (text) =>
	page.getByRole('listitem').filter({ hasText: text }).first();
const quick = async (text) => {
	await page.getByRole('button', { name: 'Search or run a command' }).click();
	await page.getByRole('combobox', { name: 'Search' }).fill(text);
	await page.keyboard.press('Enter');
};

try {
	await page.goto(url, { waitUntil: 'load' });
	await quick('Settings: Harnesses');
	await page.getByLabel('New folder', { exact: true }).fill('~/harnesses');
	await page.getByRole('button', { exact: true, name: 'Add' }).click();
	await page.getByRole('button', { name: 'Remove ~/harnesses' }).waitFor();
	await leaveSettings(page);
	await quick('Settings: Claude');
	await goToSetting(page, 'claude/access');
	await row('Reads a ticket').scrollIntoViewIfNeeded();

	await check(
		'each says what it may do, and none is on by itself',
		async () => {
			await row('Reads a ticket').getByText('Not approved').waitFor();
			await row('Reads a ticket')
				.getByText('tickets.example.com · names TICKETS_TOKEN')
				.waitFor();
			await row('draft').getByText('Broken').waitFor();
			expect(
				(await row('draft')
					.getByRole('button', { name: /^Review/u })
					.count()) === 0,
				'a broken one can be approved',
			);
			expect(
				(await page.getByRole('switch', { name: /^Give/u }).count()) ===
					0,
				'one can be given before it is approved',
			);
			await shot('1-list');
		},
	);

	await check('one that could send files says so', async () => {
		await page.getByRole('button', { name: 'Review glossary' }).click();

		const dialog = page.getByRole('dialog', { name: 'Approve glossary' });

		await dialog
			.getByText('it could send your files to words.example.com')
			.waitFor();
		await dialog.getByText('docs/glossary.md').first().waitFor();
		await shot('2-approve');
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'hidden' });
	});

	await check(
		'approved, it is turned on for a harness and tried',
		async () => {
			await page.getByRole('button', { name: 'Review ticket' }).click();
			await page
				.getByRole('button', { exact: true, name: 'Approve' })
				.click();
			await row('Reads a ticket').getByText('Approved').waitFor();

			const place = page.getByLabel('Where', { exact: true });
			const [, harness] = await place
				.locator('option')
				.evaluateAll((all) => all.map(({ value }) => value));

			await place.selectOption(harness);

			const give = page.getByRole('switch', {
				name: 'Give ticket to this harness',
			});

			await give.scrollIntoViewIfNeeded();
			await give.click();
			await page.getByText('take about 62 tokens').waitFor();
			await page.getByRole('button', { name: 'Try ticket' }).click();

			const dialog = page.getByRole('dialog', { name: 'Try ticket' });

			await dialog.getByLabel('id').fill('42');
			await dialog.getByRole('button', { name: 'Try it' }).click();
			await dialog.getByText('"id": "42"').waitFor();
			await shot('3-try');
			await page.keyboard.press('Escape');
			await dialog.waitFor({ state: 'hidden' });
		},
	);

	await check('the approval is taken back', async () => {
		await page.getByRole('button', { name: 'More for ticket' }).click();
		await page
			.getByRole('menuitem', { name: 'Take the approval back' })
			.click();
		await row('Reads a ticket').getByText('Not approved').waitFor();
	});

	await check('a new one is made and opened to be written', async () => {
		// it opens in the workspace: what waits in the settings is applied first
		await applySettings(page);
		await page.getByRole('button', { name: 'New tool' }).click();

		const dialog = page.getByRole('dialog', { name: 'New tool' });

		await dialog.getByLabel('Name').fill('read_notes');
		await shot('4-new');
		await dialog.getByRole('button', { name: 'Create and edit' }).click();
		await page.getByRole('tab', { name: /read_notes\.js/u }).waitFor();
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exitCode = failed.length + problems.length > 0 ? 1 : 0;
