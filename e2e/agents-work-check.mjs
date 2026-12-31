#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what there is for
 * working with many agents: going to the one that waits, naming it a file or some of
 * its lines, seeing what changed in its folder, and one in a folder of its own.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/agents-work-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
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

const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 14).join(' / '),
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
		viewport: { height: 800, width: 1400 },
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
	const ask = page.getByRole('dialog', {
		name: 'An agent in its own worktree',
	});
	const git = page.getByRole('region', { name: 'Git' });
	const agents = page.getByRole('complementary', { name: 'Agents' });
	const tabs = page.getByRole('tab');
	const item = (name) => page.getByRole('menuitem', { exact: true, name });
	const typed = () =>
		page.evaluate(() =>
			[...document.querySelectorAll('.xterm-rows')]
				.map((rows) => rows.textContent)
				.join('\n'),
		);
	const has = (text) =>
		page.waitForFunction(
			(wanted) =>
				[...document.querySelectorAll('.xterm-rows')].some((rows) =>
					rows.textContent.replaceAll('\u00A0', ' ').includes(wanted),
				),
			text,
		);

	page.setDefaultTimeout(6000);
	page.on('pageerror', ({ message }) => problems.push(`page: ${message}`));
	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	await page.goto(url, { waitUntil: 'load' });
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await tabs.first().waitFor();

	await check('an agent is opened in a folder of its own', async () => {
		// it is offered once the folder is known to be of a repository
		await page.getByRole('button', { name: /main/u }).first().waitFor();
		await quick('Start Claude in its own worktree');
		await ask.getByRole('textbox').waitFor();
		expect(
			(await ask.getByRole('textbox').inputValue()) === 'agent/api-1',
			'the name is not offered',
		);
		await shot('01-ask');
		await ask
			.getByRole('button', { name: 'Create and open Claude' })
			.click();
		await page.getByRole('tab', { name: /agent-api-1/u }).waitFor();
	});

	await check(
		'what is changed in its folder is told, and opened',
		async () => {
			if (!(await agents.isVisible()))
				await page.keyboard.press('Control+Shift+A');
			await agents
				.getByRole('button', { name: /files changed/u })
				.waitFor();
			await shot('02-changes');
			await agents
				.getByRole('button', { name: /files changed/u })
				.click();
			await page.locator('[data-diff-viewer]').waitFor();
		},
	);

	await check('a file and its lines are named to it, not sent', async () => {
		await page.keyboard.press('Control+Shift+E');
		// the tree has slid in: a menu closes when what it is about moves
		await page.waitForTimeout(500);
		await page
			.getByRole('treeitem', { name: /README\.md/u })
			.click({ button: 'right' });
		await item('Mention in the agent').click();
		await has('README.md');
		await page.getByRole('treeitem', { name: /README\.md/u }).dblclick();
		await page
			.getByRole('radio', { name: 'Source' })
			.check({ force: true });
		await page.locator('[data-code-viewer] .cm-line').first().click();
		await page.keyboard.press('Shift+ArrowDown');
		await page.keyboard.press('Shift+ArrowDown');
		await page.keyboard.press('Alt+k');
		await has('README.md#L1-3');
		await shot('03-mention');
	});

	await check('the next one that waits is gone to', async () => {
		await tabs.first().click();
		await page.keyboard.press('Control+Shift+J');
		await page.waitForTimeout(300);
		expect((await typed()).length > 0, 'nothing is on show');
	});

	await check('its folder is taken away, and its branch is not', async () => {
		await tabs.first().click();
		await page.keyboard.press('Control+Shift+G');

		const list = git.getByRole('region', { name: 'Worktrees' });

		await list.getByRole('button', { name: /^agent\/api-1/u }).hover();
		await shot('04-worktrees');
		await list
			.getByRole('button', { name: 'Remove the worktree agent/api-1' })
			.click();
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: 'Remove' })
			.click();
		await list.waitFor({ state: 'detached' });
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
