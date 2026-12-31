#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what an agent has in
 * the background: the button of its bar, the list of what runs and what ended, and what
 * each one writes, as it writes it. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/agent-jobs-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startAgent, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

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
	const button = page.locator('[data-agent-bar]:visible [data-jobs]');
	const panel = page.getByRole('dialog', { name: 'Background jobs' });
	const says = (jobs, state) =>
		page.evaluate((told) => globalThis.__vektoraAgentSays(told), {
			jobs,
			...(state && { state }),
		});
	const check = async (name, run) => {
		try {
			await run();
			results.push({ name, ok: true });
		} catch (error) {
			results.push({
				error: String(error).split('\n').slice(0, 4).join(' / '),
				name,
				ok: false,
			});
		}
		if (shots)
			await page.screenshot({
				path: join(shots, `jobs-${results.length}.png`),
			});
	};
	const job = (id, kind, text, command) => ({ command, id, kind, text });
	const serve = job(
		'b1',
		'shell',
		'Start the dev server',
		'bun run dev --host',
	);
	const look = job('a1', 'subagent', 'Look for the slow query', 'Find it');

	page.setDefaultTimeout(6000);
	page.on('pageerror', ({ message }) => problems.push(message));
	await page.goto(process.env.VEKTORA_URL ?? 'http://localhost:1420');
	await startTerminal(page);
	await startAgent(page);

	await check(
		'nothing is offered until something is left running',
		async () => {
			expect((await button.count()) === 0, 'the button is there');
			await says({ event: 'started', job: serve });
			await says({ event: 'started', job: look });
			await button.waitFor();
			expect(
				(await button.innerText()).trim() === '2',
				'it does not count 2',
			);
			// a command in the background is not the agent at work
			expect(
				(await page.locator('[data-agent-bar][data-free]').count()) ===
					1,
				'the agent is no longer ready',
			);
		},
	);

	await check(
		'what Claude says of them opens the list with a click',
		async () => {
			await page.locator('.xterm-screen:visible').first().click();
			await page.keyboard.type('shells');
			await page.keyboard.press('Enter');
			await page.waitForTimeout(300);

			const at = await page.evaluate(() => {
				const row = [...document.querySelectorAll('.xterm-rows > div')]
					.filter((one) => one.checkVisibility())
					.findLast((one) => one.textContent.includes('· 2 shells'));
				const { height, left, top } = row.getBoundingClientRect();
				const text = document.createRange();
				const last = row.lastElementChild ?? row;

				text.selectNodeContents(last);

				return {
					x: (text.getBoundingClientRect().right || left) - 12,
					y: top + height / 2,
				};
			});

			await page.mouse.move(at.x - 3, at.y);
			await page.mouse.move(at.x, at.y);
			await page.waitForTimeout(300);
			await page.mouse.click(at.x, at.y);
			await panel.waitFor();
			await button.click();
			await panel.waitFor({ state: 'hidden' });
		},
	);

	await check('what one writes is followed', async () => {
		await button.click();
		await panel
			.getByRole('button', { name: /Start the dev server/u })
			.click();
		await panel.getByText('bun run dev --host').waitFor();
		await panel.getByText('line 1 of b1').waitFor();
		await panel.getByText('line 3 of b1').waitFor();
	});

	await check('one that ends goes with the ones that ended', async () => {
		await says({ event: 'left', jobs: [look] }, 'idle');
		await panel
			.getByRole('region', { name: 'Ended' })
			.getByRole('button', { name: /Start the dev server/u })
			.waitFor();
		expect((await button.innerText()).trim() === '1', 'it still counts it');

		// what it wrote is not asked for again and again
		const output = panel.getByLabel('What it wrote');

		await page.waitForTimeout(1200);

		const before = await output.innerText();

		await page.waitForTimeout(2200);
		expect((await output.innerText()) === before, 'it is still followed');
	});

	await check('its list is opened in Claude, to stop one', async () => {
		await panel.getByRole('button', { name: 'Manage in Claude' }).click();
		await panel.waitFor({ state: 'hidden' });
		await page.waitForFunction(() =>
			Object.values(globalThis.__vektoraTerminals())
				.join('\n')
				.includes('/tasks'),
		);
	});

	await check('what it wrote opens as a tab', async () => {
		const before = await page.getByRole('tab').count();

		await button.click();
		await panel.getByRole('button', { name: 'Open as a tab' }).click();
		await panel.waitFor({ state: 'hidden' });
		await page.waitForFunction(
			(count) => document.querySelectorAll('[role="tab"]').length > count,
			before,
		);
	});
} finally {
	await browser.close();
}

const ok = problems.length === 0 && results.every((one) => one.ok);

console.log(JSON.stringify({ ok, problems, results }, null, 2));
process.exit(ok ? 0 : 1);
