#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), how much of the
 * subscription is used, in the status bar: what it says before an agent told it, the
 * limits it lists after, and that it is still there in the next run. And what opening
 * an agent does: Claude, or only a terminal in its folder. The core is imitated
 * (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/usage-check.mjs [--shots <dir>]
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
	const context = await browser.newContext({
		locale: 'en-US',
		viewport: { height: 780, width: 1240 },
	});
	const page = await context.newPage();
	const footer = page.locator('footer');
	const panel = page.getByRole('dialog', { name: 'Usage' });
	const tabs = page.getByRole('tab');
	const run = async (text) => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
		await page.keyboard.press('Enter');
	};
	const settings = page.getByRole('dialog', { name: 'Settings' });
	/** The agents are the ones of a folder that is added: nothing of it is kept. */
	const addAgents = async () => {
		await run('Settings: Harnesses');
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
	};
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const start = () =>
		page.goto(url, { timeout: 30_000, waitUntil: 'networkidle' });

	page.setDefaultTimeout(6000);
	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await start();

	await check('before an agent told it, Claude is asked', async () => {
		await footer.getByRole('button', { name: 'Usage' }).click();
		await panel.getByText('41%').first().waitFor();
		await page.keyboard.press('Escape');
		await panel.waitFor({ state: 'hidden' });
	});

	await check('an agent tells it, and the session is in sight', async () => {
		await addAgents();
		await run('Start Incidents');
		await tabs.first().waitFor();
		await footer.getByRole('button', { name: 'Session 37%' }).click();

		const bars = await panel
			.getByRole('progressbar')
			.evaluateAll((all) =>
				all.map((bar) => bar.getAttribute('aria-valuenow')),
			);

		// what the agent told is newer; what only the question said stays
		expect(bars.join() === '37.4,81,92,12', `the bars say ${bars.join()}`);
		await panel.getByText('Week, Fable').waitFor();
		const said = await panel.innerText();

		expect(/Starts again in 3 hours/u.test(said), `it says: ${said}`);
		await panel.getByRole('cell', { name: 'Sonnet 5.6' }).waitFor();
		await shot('panel');
	});

	await check('its detail opens in a tab of its own', async () => {
		const before = await tabs.count();

		await panel
			.getByRole('button', { name: 'See the detail in Claude Code' })
			.click();
		await panel.waitFor({ state: 'hidden' });
		await page.waitForFunction(
			(count) =>
				document.querySelectorAll('[role="tab"]').length === count,
			before + 1,
		);
	});

	await check('the next run still knows it', async () => {
		await start();
		await footer.getByRole('button', { name: 'Session 37%' }).waitFor();
	});

	await check('an agent can open with only a terminal', async () => {
		await addAgents();
		await run('Settings: At work');

		await settings
			.getByRole('radio', { name: 'Only a terminal in its folder' })
			.check({ force: true });
		await shot('setting');
		await leaveSettings(page);
		await run('Incidents');
		await tabs.first().waitFor();

		const text = await page.waitForFunction(() => {
			const [shown] = Object.values(globalThis.__vektoraTerminals());

			return shown?.includes('Browser preview of') && shown;
		});
		const said = await text.jsonValue();

		expect(!said.includes('preview of claude'), `it opened ${said}`);
		await shot('terminal');
	});

	expect(problems.length === 0, problems.join('\n'));
} catch (error) {
	results.push({ error: String(error), name: 'the page', ok: false });
} finally {
	await browser.close();
}

console.log(JSON.stringify({ problems, results }, null, 2));
if (results.some(({ ok }) => !ok)) process.exit(1);
