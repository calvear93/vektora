#!/usr/bin/env node
/**
 * Measures, in the real app, how long the shell takes to be there once an agent ends: with
 * the one that waits behind it, and with one started then. A program of this check stands
 * for the agent, so no tokens are spent.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/spare-shell-real-check.mjs
 *
 * Env: VEKTORA_CDP_PORT (9421).
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9421);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const root = mkdtempSync(join(tmpdir(), 'vektora-spare-'));
const config = join(root, 'config');
const tool = join(root, 'agent.mjs');
const command = join(root, process.platform === 'win32' ? 'agent.cmd' : 'agent');

mkdirSync(config);
mkdirSync(join(root, 'greeter'));
writeFileSync(
	tool,
	`if (process.argv.includes('--version')) { console.log('0.0.0'); process.exit(0); }
console.log('made-up agent: ready');
process.stdin.setRawMode?.(true);
process.stdin.on('data', (data) => { if (String(data).includes('q')) process.exit(0); });
`,
);
writeFileSync(
	command,
	process.platform === 'win32'
		? `@"${process.execPath}" "${tool}" %*\r\n`
		: `#!/bin/sh\nexec "${process.execPath}" "${tool}" "$@"\n`,
	{ mode: 0o755 },
);
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({
		harnessRoots: [{ path: root, pattern: 'greeter' }],
		providers: [{ command, id: 'claude' }],
		window: { railOffered: true },
	}),
);

const env = { ...process.env };

for (const name of Object.keys(env))
	if (/^VEKTORA_|^CLAUDE/u.test(name)) delete env[name];

const app = spawn(process.env.VEKTORA_EXE ?? '', [], {
	env: {
		...env,
		CLAUDE_CONFIG_DIR: join(root, 'claude'),
		VEKTORA_CONFIG_DIR: config,
		// covered by another window it goes on drawing: the frames are what is measured
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-features=CalculateNativeWinOcclusion`,
	},
	stdio: 'ignore',
});
const times = { ready: [], started: [] };
let browser;

try {
	for (let tries = 0; !browser; tries++)
		try {
			browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
		} catch (error) {
			if (tries > 60) throw error;
			await sleep(500);
		}

	const page = browser
		.contexts()
		.flatMap((context) => context.pages())
		.find((one) => !one.url().startsWith('devtools'));

	page.setDefaultTimeout(20_000);
	await startTerminal(page);

	for (const way of ['started', 'ready', 'started', 'ready', 'started', 'ready']) {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill('Start ');
		await page.getByRole('option', { name: /^Start /u }).first().waitFor();
		await page.keyboard.press('Enter');

		await page.waitForFunction(() =>
			Object.values(globalThis.__vektoraTerminals()).some((text) =>
				text.includes('made-up agent: ready'),
			),
		);
		// the one that waits is started some seconds after, and reads its profile
		if (way === 'ready') {
			await page
				.locator('[data-spare-shell] [data-pane]')
				.waitFor({ state: 'attached' });
			await sleep(5000);
		} else await sleep(1000);

		await page.locator('[data-pane]:visible .xterm-screen').last().click();

		// from the press that ends it to a prompt that can be written in
		await page.evaluate(() => {
			globalThis.__pressed = new Promise((done) => {
				globalThis.addEventListener(
					'keydown',
					() => done(performance.now()),
					{ capture: true, once: true },
				);
			});
		});
		await page.keyboard.press('q');
		times[way].push(
			await page.evaluate(async () => {
				const from = await globalThis.__pressed;

				while (performance.now() - from < 15_000) {
					const pane = [
						...document.querySelectorAll('[data-pane]'),
					].findLast((one) =>
						one.checkVisibility({ visibilityProperty: true }),
					);
					const text =
						globalThis.__vektoraTerminals()[pane?.dataset.pane] ??
						'made-up agent';

					if (text.trim() && !text.includes('made-up agent')) break;

					// not by frames: there are none while the window is covered
					await new Promise((next) => {
						setTimeout(next, 8);
					});
				}

				return Math.round(performance.now() - from);
			}),
		);
	}
} finally {
	await browser?.close().catch(() => undefined);
	try {
		execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], {
			stdio: 'ignore',
		});
	} catch {
		// it was closed already
	}
	await sleep(1000);
	rmSync(root, { force: true, maxRetries: 5, recursive: true, retryDelay: 300 });
}

const middle = (list) => list.toSorted((one, other) => one - other)[1];
const ok = middle(times.ready) < middle(times.started) / 2;

console.log(JSON.stringify({ ok, times }));
process.exit(ok ? 0 : 1);
