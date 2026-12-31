#!/usr/bin/env node
/**
 * Checks, in the real app, who takes Ctrl+R in a terminal: the app, for the last folders,
 * or the program, when the settings say so. With PowerShell and with the real Claude Code,
 * which both look in their history with it; and that the window is not loaded again.
 *
 * Claude speaks to a server of this check and works with settings of its own: no tokens
 * are spent, and nothing of the person is read or written.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/recent-real-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CDP_PORT (9396).
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { claudeEnv, claudeHome, serveClaude } from './claude-api.lib.mjs';
import { goToSetting, leaveSettings, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9396);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'vektora-recent-'));
const work = join(root, 'demo-project');
const config = join(root, 'config');
const claude = join(root, 'claude');

mkdirSync(work);
mkdirSync(config);
claudeHome(claude, work);
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({ language: 'en', window: { railOffered: true } }),
);

const api = await serveClaude(() => ({ text: 'Hello' }));
const app = spawn(process.env.VEKTORA_EXE, [], {
	stdio: 'ignore',
	env: {
		...process.env,
		...claudeEnv(api.url, claude),
		VEKTORA_CONFIG_DIR: config,
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
	},
});
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};
let browser;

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

page.setDefaultTimeout(15_000);

const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		if (shots)
			await page
				.screenshot({
					path: join(shots, `failed-${results.length}.png`),
				})
				.catch(() => undefined);
		results.push({
			error: String(error).split('\n').slice(0, 4).join(' '),
			name,
			ok: false,
		});
	}
};
const terminal = page.locator('[data-pane]:visible .xterm').first();
const field = page.getByRole('combobox', { name: 'Search' });
/** What the terminal shows, by its rows. */
const screen = () => terminal.locator('.xterm-rows').innerText();
const shows = async (pattern, seconds = 15) => {
	for (let tries = 0; tries < seconds * 5; tries++) {
		if (pattern.test(await screen())) return;
		await sleep(200);
	}
	throw new Error(`no ${pattern} in: ${(await screen()).trim().slice(-300)}`);
};
const toTerminal = () => terminal.click({ position: { x: 400, y: 300 } });
const line = async (text) => {
	await page.keyboard.type(text);
	await sleep(300);
	await page.keyboard.press('Enter');
};
const setting = async (wanted) => {
	await page.keyboard.press('Control+,');

	const settings = page.getByRole('dialog', { name: 'Settings' });
	const toggle = settings.getByRole('switch', {
		name: /^Open recent folders/u,
	});

	await goToSetting(settings, 'keyboard/find');
	if ((await toggle.isChecked()) !== wanted) await toggle.click();
	await leaveSettings(page);
	await toTerminal();
};
const ofTheApp = async () => {
	await page.keyboard.press('Control+r');
	await field.waitFor();
	await page.getByRole('option', { name: /demo-project/u }).waitFor();
	if (shots) await page.screenshot({ path: join(shots, 'recent.png') });
	await page.keyboard.press('Escape');
	await field.waitFor({ state: 'detached' });
};
const ofTheProgram = async (sign, name) => {
	await page.keyboard.press('Control+r');
	await shows(sign);
	expect((await field.count()) === 0, 'the app took it too');
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	await page.keyboard.press('Escape');
	await sleep(400);
};

try {
	await startTerminal(page);
	await page.evaluate((path) => {
		globalThis.__stays = true;
		localStorage.setItem(
			'vektora.recent-places',
			JSON.stringify([{ kind: 'terminal', path }]),
		);
		window.dispatchEvent(
			new StorageEvent('storage', {
				key: 'vektora.recent-places',
				newValue: JSON.stringify([{ kind: 'terminal', path }]),
				storageArea: localStorage,
			}),
		);
	}, work);
	await toTerminal();
	await shows(/[>➜❯$]/u);

	const SHELL = /bck-i-search/u;
	const CLAUDE = /search prompts|filter history/iu;

	await check('PowerShell: it is of the app', ofTheApp);
	await setting(false);
	await check('PowerShell: set so, of its history', () =>
		ofTheProgram(SHELL, 'shell'),
	);
	await line(`cd "${work}"; claude`);
	await check('Claude: set so, of its history', async () => {
		await shows(/\? for shortcuts|❯|│ >/u, 30);
		await sleep(1500);
		await ofTheProgram(CLAUDE, 'claude');
	});
	await setting(true);
	await check('Claude: it is of the app', ofTheApp);
	await check('the window was not loaded again', async () => {
		expect(
			await page.evaluate(() => globalThis.__stays === true),
			'it was',
		);
	});
} finally {
	await browser.close().catch(() => undefined);
	api.close();
	try {
		execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], {
			stdio: 'ignore',
		});
	} catch {
		// it had ended
	}
	await sleep(800);
	rmSync(root, {
		force: true,
		maxRetries: 5,
		recursive: true,
		retryDelay: 300,
	});
}

console.log(JSON.stringify({ results }, null, 2));
process.exit(results.every(({ ok }) => ok) ? 0 : 1);
