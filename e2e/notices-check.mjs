#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the notices: what
 * waits is counted until its tab is looked at, however the person gets there, and what
 * was seen stays in a history by day that is drawn by parts, is remembered and can be
 * cleared. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/notices-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const url = process.env.VEKTORA_URL ?? 'http://localhost:1420';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];
const results = [];
const problems = [];
const KEY = 'vektora.notices';

if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

try {
	const context = await browser.newContext({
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
				error: String(error).split('\n').slice(0, 3).join(' '),
				name,
				ok: false,
			});
			await page.keyboard.press('Escape');
		}
	};
	const bar = page.locator('footer');
	const count = (much) =>
		bar.getByRole('button', {
			exact: true,
			name: much ? `Notifications: ${much}` : 'No notifications',
		});
	const panel = page.getByRole('dialog', { name: 'Notifications' });
	const quick = async (text) => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
		await page.keyboard.press('Enter');
	};
	/** Has an agent ask for the person while they look at the first tab. */
	const ask = async (harness) => {
		await quick(`Start ${harness}`);

		const tab = page.locator('[data-tab-id][data-active]');

		// a terminal's one is the first: the new one takes its place
		await page.waitForFunction(
			() =>
				document.querySelector('[data-tab-id][data-active]') !==
				document.querySelector('[data-tab-id]'),
		);

		const id = await tab.getAttribute('data-tab-id');

		await page.getByRole('tab').first().click();
		await page.mouse.move(900, 740);
		await page.locator(`[data-tab-id="${id}"][data-attention]`).waitFor();

		return id;
	};

	page.setDefaultTimeout(6000);
	page.on('pageerror', (error) => problems.push(String(error)));
	page.on('console', (message) => {
		if (message.type() === 'error') problems.push(message.text());
	});
	await page.goto(url, { waitUntil: 'load' });
	await startTerminal(page);

	// the agents of the preview live in a folder it is told of
	await page.getByRole('button', { name: 'Add a folder' }).first().click();
	await page.getByText('Incidents', { exact: true }).first().waitFor();

	let tabId;

	await check(
		'one that waits is counted, and opening it goes there',
		async () => {
			tabId = await ask('Incidents');
			await count(1).click();
			await panel.getByRole('region', { name: 'New' }).waitFor();
			await shot('1-pending');
			await panel
				.getByRole('button', { name: /^Incidents needs you/u })
				.click();
			await page
				.locator(`[data-tab-id="${tabId}"][data-active]`)
				.waitFor();
			await count(0).waitFor();
		},
	);

	await check(
		'looking at its tab is enough, with a shortcut too',
		async () => {
			await page.getByRole('tab').first().click();

			const other = await ask('Reviews');

			await count(1).waitFor();
			await page.keyboard.press('Alt+ArrowDown');
			for (let step = 0; step < 4; step += 1) {
				if (
					await page
						.locator(`[data-tab-id="${other}"][data-active]`)
						.count()
				)
					break;
				await page.keyboard.press('Alt+ArrowDown');
				await page.waitForTimeout(80);
			}
			await page
				.locator(`[data-tab-id="${other}"][data-active]`)
				.waitFor();
			await count(0).waitFor();
		},
	);

	await check(
		'a subagent that ends is listed, and only its agent calls',
		async () => {
			const says = (told) =>
				page.evaluate(
					(one) => globalThis.__vektoraAgentSays(one),
					told,
				);
			const worker = (id, kind, text) => ({ id, kind, text });
			const own = page.locator('[data-tab-id][data-active]');
			const id = await own.getAttribute('data-tab-id');

			await page.waitForTimeout(3700);
			await says({ detail: 'Agent', state: 'working' });
			for (const one of [
				worker('w1', 'Explore', 'Find where the port is read'),
				worker('w2', 'Plan', 'Plan the change'),
			])
				await says({ workers: { event: 'known', worker: one } });
			// it leads others now, and says so with its crown
			await own.locator('[data-figure="orchestrator"]').first().waitFor();
			await bar.getByRole('button', { name: /working/u }).click();
			await page.locator('[data-worker="w1"]').waitFor();
			await page.waitForTimeout(250);
			await shot('2-workers');
			await page.keyboard.press('Escape');

			await page.getByRole('tab').first().click();
			await page.mouse.move(900, 740);
			await says({
				state: 'working',
				workers: {
					event: 'left',
					workers: [
						worker('w1', 'Explore', 'Find where the port is read'),
						worker('w2', 'Plan', 'Plan the change'),
					],
				},
			});
			for (const one of [
				worker('w1', 'Explore', 'It is in config.ts'),
				worker('w2', 'Plan', 'Three steps'),
			])
				await says({ workers: { event: 'ended', worker: one } });
			await page.waitForTimeout(300);
			await count(0).click();

			const row = panel.getByRole('button', {
				name: /^2 subagents finished/u,
			});

			await row.click();
			await panel.getByText(/Find where the port is read/u).waitFor();
			await shot('2-workers-ended');
			expect(
				(await page
					.locator(`[data-tab-id="${id}"][data-attention]`)
					.count()) === 0,
				'a subagent made the tab blink',
			);
			await page.keyboard.press('Escape');

			// now it is its agent that is done, with what it said
			await says({
				detail: 'The port is read in config.ts.',
				state: 'idle',
				workers: { event: 'left', workers: [] },
			});
			await page
				.locator(`[data-tab-id="${id}"][data-attention="done"]`)
				.waitFor();
			await count(1).click();
			await panel
				.getByText('The port is read in config.ts.')
				.first()
				.waitFor();
			await shot('2-done');
			await page.keyboard.press('Escape');
			await page
				.locator(`[data-tab-id="${id}"]`)
				.getByRole('tab')
				.click();
			await count(0).waitFor();
		},
	);

	await check('a run of a task is seen with the runs', async () => {
		await page.evaluate((key) => {
			const kept = JSON.parse(localStorage.getItem(key) ?? '[]');
			const value = JSON.stringify([
				{
					at: Date.now(),
					id: 'run',
					runId: 'r-1',
					title: 'Nightly: done',
					tone: 'success',
				},
				...kept,
			]);

			// as another window does it
			localStorage.setItem(key, value);
			dispatchEvent(
				new StorageEvent('storage', {
					key,
					newValue: value,
					storageArea: localStorage,
				}),
			);
		}, KEY);
		await count(1).click();
		await panel.getByRole('button', { name: /^Nightly: done/u }).click();
		await page.getByRole('dialog', { name: /History/u }).waitFor();
		await count(0).waitFor();
		await page.keyboard.press('Escape');
	});

	await check('one about no tab was seen once it is read', async () => {
		await page.evaluate(() =>
			globalThis.__vektoraDrop({
				paths: ['//server/share/project'],
				type: 'drop',
			}),
		);
		await count(1).click();
		await panel
			.getByRole('button', { name: /^That cannot be opened here/u })
			.waitFor();
		await page.keyboard.press('Escape');
		await count(0).waitFor();
	});

	/* what Claude asks in the terminal of an agent, answered from the panel */
	const askTool = (change) =>
		page.evaluate((ask) => globalThis.__vektoraClaudeAsks(ask), change);
	const told = () =>
		page.evaluate(() => globalThis.__vektoraClaudeTold.at(-1)?.answer);

	await check('what Claude waits for is answered in the panel', async () => {
		await askTool({ input: { command: 'bun test' }, tool: 'Bash' });
		await askTool({
			input: { command: 'rm -rf build && git push --force' },
			tool: 'Bash',
		});
		await bar.getByRole('button', { name: /^Notifications: \d/u }).click();

		const waiting = panel.getByRole('region', { name: 'Waiting for you' });

		await waiting.getByText('bun test').first().waitFor();
		await shot('4-waiting');
		// it does not take a press that may have been for what was there before
		await page.waitForTimeout(500);
		await waiting
			.getByRole('button', { exact: true, name: 'Allow' })
			.click();
		expect((await told()).kind === 'allow', 'it was not allowed');
		// what is dangerous asks twice here too
		await page.waitForTimeout(500);
		await waiting
			.getByRole('button', { exact: true, name: 'Allow' })
			.click();
		await page.waitForTimeout(500);
		expect(
			(await page.evaluate(
				() => globalThis.__vektoraClaudeTold.length,
			)) === 1,
			'one press was enough',
		);
		await shot('5-risky');
		await waiting
			.getByRole('button', { exact: true, name: 'Reject' })
			.click();
		await waiting.getByRole('textbox').fill('not to main');
		await page.keyboard.press('Enter');
		await waiting.waitFor({ state: 'detached' });
		expect((await told()).message === 'not to main', 'the reason was lost');
		// the card went away with the keyboard in it: the panel still closes
		await page.keyboard.press('Escape');
		await panel.waitFor({ state: 'hidden' });
	});

	await check('an agent that ended is answered from its notice', async () => {
		const about = await page.evaluate(() => ({
			paneId: document
				.querySelector('[data-agent-bar]')
				.closest('[data-pane-frame]').dataset.paneFrame,
			tabId: document.querySelector('[data-tab-id][data-active]').dataset
				.tabId,
		}));

		// one of the tab on show is seen at once: it is told from another
		await page.getByRole('tab').first().click();
		await page.evaluate(
			([key, { paneId, tabId }]) => {
				const value = JSON.stringify([
					{
						at: Date.now(),
						id: 'ended',
						paneId,
						tabId,
						title: 'Incidents is done',
						tone: 'success',
					},
				]);

				localStorage.setItem(key, value);
				dispatchEvent(
					new StorageEvent('storage', {
						key,
						newValue: value,
						storageArea: localStorage,
					}),
				);
			},
			[KEY, about],
		);
		await count(1).click();
		await panel
			.getByRole('button', { name: 'Reply: Incidents is done' })
			.click();
		await page.keyboard.type('go on with the next one');
		await shot('6-reply');
		await page.keyboard.press('Enter');
		await page.waitForFunction(() =>
			Object.values(globalThis.__vektoraTerminals()).some((text) =>
				text.includes('you typed: go on with the next one'),
			),
		);
		await page.keyboard.press('Escape');
		await count(0).waitFor();
	});

	await check('it can be told not to disturb', async () => {
		await count(0).click();
		await panel.getByRole('button', { name: 'Do not disturb' }).click();
		expect(
			(await panel
				.getByRole('button', { name: 'Do not disturb' })
				.getAttribute('aria-pressed')) === 'true',
			'it is not on',
		);
		await panel.getByRole('button', { name: 'Do not disturb' }).click();
		await page.keyboard.press('Escape');
	});

	await check('what was seen is there after starting again', async () => {
		await page.evaluate((key) => {
			const day = 86_400_000;
			const old = Array.from({ length: 180 }, (_, index) => ({
				at: Date.now() - day - index * 3_600_000,
				body: `What the agent said, number ${index}`,
				id: `old-${index}`,
				readAt: 1,
				tabId: 'gone',
				title: `Reviews is done ${index}`,
				tone: index % 7 === 0 ? 'danger' : 'success',
			}));

			localStorage.setItem(
				key,
				JSON.stringify([
					...JSON.parse(localStorage.getItem(key) ?? '[]'),
					{
						at: Date.now() - day,
						id: 'waits',
						tabId: 'gone',
						title: 'Waited for a tab',
						tone: 'warning',
					},
					...old,
				]),
			);
		}, KEY);
		await page.reload({ waitUntil: 'load' });
		await startTerminal(page);
		await count(1).waitFor();
		// its tab did not come back
		await count(0).waitFor({ timeout: 9000 });
		await count(0).click();
		await panel.getByRole('heading', { name: 'today' }).waitFor();
		await panel.getByRole('heading', { name: 'yesterday' }).waitFor();
		await shot('2-history');
	});

	await check('the history is drawn by parts, to its end', async () => {
		const rows = panel.getByRole('listitem');
		const first = await rows.count();

		expect(first <= 80, `${first} are drawn at once`);
		for (let step = 0; step < 12; step += 1) {
			await panel
				.locator('[data-notice-history]')
				.evaluate((list) => list.scrollTo(0, list.scrollHeight));
			await page.waitForTimeout(60);
		}
		await panel.getByText('Reviews is done 179', { exact: true }).waitFor();
		expect(
			(await panel.getByRole('button', { name: 'Load more' }).count()) ===
				0,
			'it still offers more',
		);
	});

	await check(
		'one whose tab is gone can be read, and goes nowhere',
		async () => {
			await panel
				.getByText('Reviews is done 179', { exact: true })
				.waitFor();
			expect(
				(await panel
					.getByRole('button', { name: /^Reviews is done 179/u })
					.count()) === 0,
				'it offers to go',
			);
		},
	);

	await check('one is taken away, and all of it once confirmed', async () => {
		await panel
			.getByRole('button', { name: 'Dismiss: Reviews is done 179' })
			.click();
		await panel
			.getByText('Reviews is done 179', { exact: true })
			.waitFor({ state: 'detached' });
		await panel.getByRole('button', { name: 'Clear history' }).click();

		const sure = page.getByRole('alertdialog');

		await sure.waitFor();
		await shot('3-clear');
		await sure.getByRole('button', { name: 'Clear history' }).click();
		await sure.waitFor({ state: 'detached' });
		await page.waitForFunction(
			(key) => localStorage.getItem(key) === '[]',
			KEY,
		);
	});

	await check('what cannot be read is no reason to stop', async () => {
		await page.evaluate(
			(key) => localStorage.setItem(key, '[4,{"id":1},null]'),
			KEY,
		);
		await page.reload({ waitUntil: 'load' });
		await startTerminal(page);
		await count(0).click();
		await panel.getByText(/^Nothing new/u).waitFor();
	});
	await context.close();
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exitCode = failed.length + problems.length > 0 ? 1 : 0;
