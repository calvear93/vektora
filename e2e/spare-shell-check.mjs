#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the shell that waits
 * behind the agent in use: it is not seen, it is the one left when the agent ends, and it
 * goes with the pane of the agent. And that Claude, opened from the menu of a tab, takes the
 * place of its shell, which comes back. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/spare-shell-check.mjs
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startAgent, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const results = [];
const problems = [];
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};
const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

try {
	const page = await browser.newPage({
		locale: 'en-US',
		viewport: { height: 780, width: 1240 },
	});
	const spare = page.locator('[data-spare-shell] [data-pane]');
	const terminals = () =>
		page.evaluate(() => Object.keys(globalThis.__vektoraTerminals()));
	const check = async (name, run) => {
		try {
			await run();
			results.push({ name, ok: true });
		} catch (error) {
			results.push({
				error: String(error).split('\n').slice(0, 4).join(' / '),
				name,
				ok: false,
				page: await page.evaluate(() => document.querySelector('dialog[open]')?.textContent),
			});
		}
	};

	page.setDefaultTimeout(9000);
	page.on('pageerror', ({ message }) => problems.push(message));
	await page.goto(process.env.VEKTORA_URL ?? 'http://localhost:1420');
	await startTerminal(page);
	await startAgent(page);

	let id = '';

	await check('a while after the agent a shell waits, out of sight', async () => {
		expect((await spare.count()) === 0, 'it did not let the agent start');
		await spare.waitFor({ state: 'attached' });
		id = await spare.getAttribute('data-pane');
		expect(!(await spare.isVisible()), 'it is seen');
		expect(
			await page.evaluate(
				() => !document.activeElement?.closest('[data-spare-shell]'),
			),
			'it took the keyboard',
		);
	});

	await check('the agent ends, and that one is in its place', async () => {
		await page.locator('[data-pane]:visible .xterm-screen').last().click();
		await page.keyboard.type('exit');
		await page.keyboard.press('Enter');
		await page.locator(`[data-pane="${id}"]:visible`).waitFor();
		expect((await spare.count()) === 0, 'it is still behind something');
		await page.waitForFunction(
			(pane) =>
				Boolean(
					document.activeElement?.closest(`[data-pane="${pane}"]`),
				),
			id,
		);
		await page.keyboard.type('whoami');
		await page.waitForFunction(
			(pane) =>
				globalThis.__vektoraTerminals()[pane]?.includes('whoami'),
			id,
		);
	});

	await check('one that is not used ends with the pane of its agent', async () => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page
			.getByRole('combobox', { name: 'Search' })
			.fill('Start Incidents');
		await page.keyboard.press('Enter');
		await page.locator('[data-agent-bar][data-free]').waitFor();
		await spare.waitFor({ state: 'attached' });

		const left = await spare.getAttribute('data-pane');

		await page.locator('[data-pane]:visible .xterm-screen').last().click();
		await page.keyboard.press('Control+Shift+W');
		// closing one that is at work asks first
		await page
			.locator('dialog[open] button')
			.filter({ hasText: /close/iu })
			.last()
			.click({ timeout: 2000 })
			.catch(() => undefined);
		await spare.waitFor({ state: 'detached' });
		expect(!(await terminals()).includes(left), 'its terminal goes on');
	});

	const menu = async (name) => {
		await page.getByRole('tab').first().click({ button: 'right' });
		await page.getByRole('menuitem', { name }).click();
	};
	const shown = () =>
		page
			.locator('[data-pane]:visible')
			.first()
			.getAttribute('data-pane');
	const count = () => page.getByRole('tab').count();
	const agentBar = page.locator('[data-agent-bar]:visible');
	let shell = '';
	let before = 0;

	await check('Claude opens in the tab itself, the shell behind it', async () => {
		await page.getByRole('tab').first().click();
		await page.locator('[data-pane]:visible .xterm-screen').last().click();
		await page.keyboard.type('echo kept');
		await page.keyboard.press('Enter');
		shell = await shown();
		before = await count();
		await menu('Open Claude here');
		await agentBar.waitFor();
		expect((await count()) === before, 'it opened another tab');
		expect((await shown()) !== shell, 'it is still the shell');
		expect((await terminals()).includes(shell), 'the shell ended');
	});

	await check('with one at work, going on only says so', async () => {
		const now = await shown();

		await menu('Continue with Claude');
		await page
			.getByText('A session of Claude is active in this tab')
			.waitFor();
		expect((await shown()) === now, 'it was closed');
		expect((await count()) === before, 'it opened another tab');
	});

	await check('a new one asks before it closes the one there is', async () => {
		const now = await shown();
		const dialog = page.getByRole('alertdialog').or(page.locator('dialog[open]'));

		await menu('Open Claude here');
		await dialog.getByRole('button', { name: 'Cancel' }).click();
		// the page takes no press until it is gone
		await dialog.first().waitFor({ state: 'hidden' });
		await page.waitForTimeout(300);
		expect((await shown()) === now, 'it was closed without a yes');
		await menu('Open Claude here');
		await dialog
			.getByRole('button', { name: 'Close it and open another' })
			.click();
		await page.waitForFunction(
			(id) => !(id in globalThis.__vektoraTerminals()),
			now,
		);
		await agentBar.waitFor();
		expect((await count()) === before, 'it opened another tab');
	});

	await check('it ends, and the shell is back with what was in it', async () => {
		await page.locator('[data-pane]:visible .xterm-screen').last().click();
		await page.keyboard.type('exit');
		await page.keyboard.press('Enter');
		await page.locator(`[data-pane="${shell}"]:visible`).waitFor();
		expect(
			await page.evaluate(
				(id) => globalThis.__vektoraTerminals()[id].includes('echo kept'),
				shell,
			),
			'what was in it is gone',
		);
	});

	await check('closed with Claude in it, no shell is left behind', async () => {
		await menu('Continue with Claude');
		await agentBar.waitFor();
		await page.locator('[data-pane]:visible .xterm-screen').last().click();
		await page.keyboard.press('Control+Shift+W');
		await page
			.locator('dialog[open] button')
			.filter({ hasText: /close/iu })
			.last()
			.click({ timeout: 2000 })
			.catch(() => undefined);
		await page.waitForFunction(
			(id) => !(id in globalThis.__vektoraTerminals()),
			shell,
		);
	});
} finally {
	await browser.close();
}

const ok = problems.length === 0 && results.every((one) => one.ok);

console.log(JSON.stringify({ ok, problems, results }, null, 2));
process.exit(ok ? 0 : 1);
