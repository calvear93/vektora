#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the quick access
 * of the tabs: the menu beside the new tab button offers the profiles and the agents
 * of the harnesses, and a terminal is saved as a profile with the folder it is in and
 * the name and the look of its tab. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/quick-open-check.mjs [--shots <dir>]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { leaveSettings } from './start.lib.mjs';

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
	const page = await browser.newPage({
		viewport: { height: 780, width: 1240 },
	});
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const quick = async (text) => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
		await page.keyboard.press('Enter');
	};
	const menu = page.getByRole('button', { name: 'Choose what to open' });
	const tabs = page.getByRole('tab');

	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await page.goto(url, { waitUntil: 'networkidle' });
	await page.evaluate(() => document.fonts.ready);
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await page.getByRole('tab').first().waitFor();

	await check('the menu offers the agents of the harnesses', async () => {
		await quick('Settings: Harnesses');

		const settings = page.getByRole('dialog', { name: 'Settings' });

		await settings
			.getByLabel('New folder', { exact: true })
			.fill('~/harnesses');
		await settings
			.getByRole('button', { exact: true, name: 'Add' })
			.click();
		await settings
			.getByRole('button', { name: 'Remove ~/harnesses' })
			.waitFor();
		await leaveSettings(page);
		await menu.click();

		const agents = page.getByRole('group', { name: 'Agents' });

		await agents.getByRole('menuitem', { name: 'Incidents' }).waitFor();
		await agents.getByRole('menuitem', { name: 'Reviews' }).waitFor();
		await page
			.getByRole('group', { name: 'Terminal' })
			.getByRole('menuitem')
			.first()
			.waitFor();
		await shot('01-quick-menu');
		await agents.getByRole('menuitem', { name: 'Incidents' }).click();
		await page.locator('[data-agent-bar]').waitFor();
		expect((await tabs.count()) === 2, `tabs: ${await tabs.count()}`);
	});

	await check('an agent is not saved as a profile', async () => {
		await tabs.nth(1).click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Rename' }).waitFor();
		expect(
			(await page
				.getByRole('menuitem', { name: 'Save as a profile…' })
				.count()) === 0,
			'an agent can be saved as a profile',
		);
		await page.keyboard.press('Escape');
	});

	await check(
		'a terminal is saved as a profile, with where it is and its look',
		async () => {
			await tabs.first().click({ button: 'right' });
			await page.getByRole('menuitem', { name: 'Rename' }).click();
			await page.keyboard.type('API');
			await page.keyboard.press('Enter');
			await tabs.first().click({ button: 'right' });
			await page
				.getByRole('menuitem', { exact: true, name: 'Color' })
				.click();
			await page.getByRole('menuitemcheckbox', { name: 'Green' }).click();
			await tabs.first().click({ button: 'right' });
			await page
				.getByRole('menuitem', { name: 'Save as a profile…' })
				.click();

			const form = page.getByRole('dialog', {
				name: 'Save the terminal as a profile',
			});
			const value = (label) => form.getByLabel(label).inputValue();

			await form.waitFor();
			await shot('02-save-profile');
			expect(
				(await value('Name')) === 'API',
				`name: ${await value('Name')}`,
			);
			expect(
				(await value('Starting folder')) !== '',
				'the folder of the terminal is not in the form',
			);
			expect(
				await form
					.getByRole('button', { name: 'Tab color: Green' })
					.isVisible(),
				'the colour of the tab is not in the form',
			);
			expect((await value('Command')) !== '', 'no command in the form');

			const folder = await value('Starting folder');

			await form.getByRole('button', { name: /^Tab icon: / }).click();

			// it opens over the form, with a catalogue of hundreds
			const icons = page.getByRole('dialog', { name: 'Tab icon' });

			await icons.getByLabel('Search', { exact: true }).fill('web');
			await icons
				.getByRole('button', { exact: true, name: 'Web' })
				.click();
			await page.keyboard.press('Escape');
			await form.getByRole('button', { name: 'Save' }).click();
			await form.waitFor({ state: 'hidden' });

			const kept = await page.evaluate(() =>
				globalThis
					.__vektoraConfig()
					.shells.find(({ id }) => id === 'api'),
			);

			expect(
				kept?.cwd === folder && kept.icon === 'globe',
				`kept: ${JSON.stringify(kept)}`,
			);

			return { folder };
		},
	);

	await check('the profile that was saved opens a terminal', async () => {
		const before = await tabs.count();

		await menu.click();
		await shot('03-menu-with-saved');
		await page
			.getByRole('group', { name: 'Terminal' })
			.getByRole('menuitem', { name: 'API' })
			.click();
		await page.waitForFunction(
			(count) => document.querySelectorAll('[role="tab"]').length > count,
			before,
		);
		await shot('04-opened-from-saved');
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
