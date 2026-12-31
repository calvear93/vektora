#!/usr/bin/env node
// @ts-check
/**
 * Checks, in a real browser against the dev server (`bun run dev`), how the agents are
 * listed: by what they need of the person, with their answers at hand, and by harness,
 * in the panel and in their window. The core is imitated.
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/agents-check.mjs [--shots <dir>]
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
const at = process.argv.indexOf('--shots');
const shots = at === -1 ? undefined : process.argv[at + 1];

if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
});
const results = [];
const problems = [];
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};
const context = await browser.newContext({
	colorScheme: 'dark',
	viewport: { height: 780, width: 1280 },
});
const page = await context.newPage();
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

page.setDefaultTimeout(6000);
page.on('pageerror', (error) => problems.push(error.message));

const panel = page.getByRole('complementary', { name: 'Agents' });
const board = page.getByRole('dialog', { name: 'Agents' });
const running = panel.getByRole('region', { name: 'Running' });
const quick = async (text) => {
	await page.getByRole('button', { name: 'Search or run a command' }).click();
	await page.getByRole('combobox', { name: 'Search' }).fill(text);
	await page.keyboard.press('Enter');
};
const groups = () => running.locator('[data-group] > h4').allTextContents();
const ask = (given) =>
	page.evaluate((said) => globalThis.__vektoraClaudeAsks(said), given);
const told = () =>
	page.evaluate(() =>
		globalThis.__vektoraClaudeTold.map((one) => one.answer),
	);

try {
	await page.goto(process.env.VEKTORA_URL ?? 'http://localhost:1420', {
		waitUntil: 'networkidle',
	});
	await quick('Settings: Harnesses');

	const settings = page.getByRole('dialog', { name: 'Settings' });

	await settings
		.getByLabel('New folder', { exact: true })
		.fill('~/harnesses');
	await settings.getByRole('button', { exact: true, name: 'Add' }).click();
	await settings
		.getByRole('button', { name: 'Remove ~/harnesses' })
		.waitFor();
	await leaveSettings(page);
	if (!(await panel.isVisible()))
		await page.getByRole('button', { exact: true, name: 'Agents' }).click();
	await quick('Start Incidents');
	await running.locator('[data-status="idle"]').waitFor({ timeout: 12_000 });
	await quick('Start Reviews');
	await running
		.locator('[data-status="idle"]')
		.nth(1)
		.waitFor({ timeout: 12_000 });

	await check('the ones that are done are under Ready', async () => {
		const [name, ...rest] = await groups();

		expect(
			name === 'Ready2' && rest.length === 0,
			`groups: ${name} ${rest}`,
		);
	});
	await check('a branch with a long name stays in its card', async () => {
		const line = running
			.getByRole('button', { name: /files? changed$/u })
			.first();

		await line.waitFor();

		const [over, counted] = await line.evaluate((button) => {
			const [branch, count] = button.querySelectorAll('span');

			branch.textContent = 'feature/highlighted-times-of-the-operating-rooms';

			const card = button.closest('[data-status]').getBoundingClientRect();

			return [
				button.getBoundingClientRect().right - card.right,
				count.scrollWidth - count.clientWidth,
			];
		});

		expect(over <= 0, `it goes ${over} px out of its card`);
		expect(counted <= 0, 'how many files are changed is cut');
		await shot('long-branch');
	});
	await check('one that asks goes first, and is answered there', async () => {
		await ask({
			input: { command: 'bun run report' },
			tool: 'Bash',
		});
		await running.locator('[data-group="waiting"]').waitFor();
		expect(
			(await groups())[0] === 'Needs you1',
			`groups: ${await groups()}`,
		);
		expect(
			(await panel
				.getByRole('region', { name: 'Waiting for you' })
				.count()) === 0,
			'it is told twice',
		);
		await shot('state');
		await running.getByRole('button', { name: 'Allow' }).click();
		await running.getByRole('button', { name: 'Allow' }).waitFor({
			state: 'detached',
		});
		expect(
			(await told())[0].kind === 'allow',
			JSON.stringify(await told()),
		);
	});
	await check('what is dangerous is not allowed from there', async () => {
		const id = await ask({ input: { command: 'rm -rf /' }, tool: 'Bash' });

		await running.locator('[data-ask-row]').waitFor();
		expect(
			(await running.getByRole('button', { name: 'Allow' }).count()) ===
				0,
			'it can be allowed with no look at it',
		);
		await page.evaluate((one) => globalThis.__vektoraClaudeGone(one), id);
	});
	await check('a Claude opened in a terminal is one of them', async () => {
		await page.keyboard.press('Control+Shift+T');
		await page.waitForTimeout(700);
		await page.keyboard.type('title \u2733 Fix the login\r');
		await running.getByText('Fix the login').waitFor();
	});
	await check('by harness, each has its agents in it', async () => {
		await panel.getByRole('button', { name: 'By harness' }).click();

		const row = panel.locator('li').filter({
			has: page.getByRole('button', { name: 'Start Reviews' }),
		});

		expect(
			(await row.locator('[data-agent-card]').count()) === 1,
			'its agent is not in it',
		);
		await panel.getByText('In other folders').waitFor();
		await shot('harness');
		// the folders of the preview are lost when it is loaded again
		expect(
			(await page.evaluate(() =>
				localStorage.getItem('vektora.agents-view'),
			)) === '"harness"',
			'the choice was forgotten',
		);
	});
	await check('the window goes with it, one way and the other', async () => {
		await panel.getByRole('button', { exact: true, name: 'New' }).click();
		await board.waitFor();

		const card = board
			.locator('[data-harness-card]')
			.filter({ hasText: 'Incidents' });

		await card.locator('[data-agent-card]').first().waitFor();
		await shot('window-harness');
		await card.getByRole('button', { name: /agents? open/u }).click();
		await board
			.getByRole('heading', { level: 3, name: 'Incidents' })
			.waitFor();
		await board.getByRole('heading', { name: 'Open agents' }).waitFor();
		await shot('window-state');
		await page.emulateMedia({ colorScheme: 'light' });
		await shot('window-state-light');
	});
	await check('how it looks is changed behind its gear', async () => {
		const dialog = page.getByRole('dialog', { name: /^Configure / });

		await board
			.getByRole('button', { name: 'Configure Incidents' })
			.click();
		await dialog.getByRole('tab', { name: 'Look' }).click();
		await shot('window-look');
		await dialog.getByRole('textbox', { name: /^Name/u }).fill('On call');
		await dialog.getByRole('button', { name: 'Set as default' }).click();
		await page.waitForTimeout(200);
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'hidden' });
		await board
			.getByRole('heading', { level: 3, name: 'On call' })
			.waitFor();
		await board
			.getByRole('textbox', { name: 'What to ask On call' })
			.waitFor();
	});
	await check('a card takes the person to its terminal', async () => {
		await board.locator('[data-agent-card] > button').first().click();
		await board.waitFor({ state: 'hidden' });
		await shot('state-light');
	});
	await check('nothing goes past the edges of a narrow window', async () => {
		await page.setViewportSize({ height: 700, width: 820 });
		await panel.getByRole('button', { exact: true, name: 'New' }).click();
		await board.waitFor();
		await page.waitForTimeout(300);
		await shot('narrow');

		const wide = await board.evaluate((one) =>
			[...one.querySelectorAll('article, header, li, section')]
				.filter((part) => part.scrollWidth > part.clientWidth + 2)
				.map((part) => `${part.tagName} ${part.className}`),
		);

		expect(wide.length === 0, `wider than their place: ${wide.join(', ')}`);
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok).length;

console.log(JSON.stringify({ failed, problems, results }, null, 2));
process.exit(failed || problems.length ? 1 : 0);
