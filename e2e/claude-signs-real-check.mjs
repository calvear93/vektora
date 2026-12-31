#!/usr/bin/env node
// @ts-check
/**
 * Checks, in the real app with the real Claude Code opened by hand in a terminal and with
 * no plugin of the app, that its tab says that it works, that it asks for a permission,
 * that it was interrupted and that it is done.
 *
 * Claude speaks to a server of this check that imitates its API and works with settings
 * of its own: nothing is sent, no tokens are spent, and nothing of the person is read or
 * written.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/claude-signs-real-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CDP_PORT (9399). The console of Microsoft (`conpty.dll`,
 * `OpenConsole.exe`) has to be beside the program, as the installer leaves it.
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { claudeEnv, claudeHome, serveClaude } from './claude-api.lib.mjs';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9399);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
const root = mkdtempSync(join(tmpdir(), 'vektora-claude-signs-'));
const config = join(root, 'config');
const claude = join(root, 'claude');
const work = join(root, 'work');

mkdirSync(config);
mkdirSync(work);
claudeHome(claude, work);
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({ language: 'en', window: { railOffered: true } }),
);

const api = await serveClaude(async ({ result, text }) => {
	if (!result && text.includes('make'))
		return {
			input: { command: 'mkdir made-by-claude', description: 'Makes it' },
			tool: 'Bash',
		};
	if (text.includes('slow')) await sleep(6000);

	return { text: 'Hello' };
});
const env = { ...process.env, ...claudeEnv(api.url, claude) };

for (const name of Object.keys(env))
	if (/^VEKTORA_(?:PANE|KEY|PORT|LINK)|^CLAUDE_CODE_SSE_PORT$/u.test(name))
		delete env[name];

const app = spawn(process.env.VEKTORA_EXE ?? '', [], {
	stdio: 'ignore',
	env: {
		...env,
		VEKTORA_CONFIG_DIR: config,
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
	},
});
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

	page.setDefaultTimeout(15_000);

	const check = (name, ok, more = {}) =>
		results.push({ name, ok: Boolean(ok), ...(ok ? {} : more) });
	const tabs = page.locator('[data-tab-id]');
	const signOf = (at) => tabs.nth(at).locator('[data-sign][role="img"]');
	/** Waits for the sign of a tab; an empty name is none. */
	const says = async (at, sign, name) => {
		let seen = '';

		for (let tries = 0; tries < 40; tries++) {
			const one = signOf(at);

			// read at once: it may go between two questions
			seen = await one.evaluateAll(
				([mark]) => mark?.getAttribute('data-sign') ?? '',
			);
			if (seen === sign) break;
			await sleep(200);
		}
		check(name, seen === sign, { seen });
	};
	const shot = async (name) => {
		if (shots)
			await page.screenshot({ path: join(shots, `signs-${name}.png`) });
	};
	const type = async (line) => {
		await page.locator('[data-pane]:visible .xterm-screen').last().click();
		await page.keyboard.type(line);
		await page.keyboard.press('Enter');
	};

	await startTerminal(page);
	await sleep(2500);
	await type(
		`cd "${work.replaceAll('\\', '/')}"; claude --permission-mode default`,
	);
	await tabs.nth(0).locator('[data-figure]').waitFor({ timeout: 30_000 });
	await sleep(3000);
	await says(0, '', 'at rest it has none');
	await type('slow one');
	await says(0, 'working', 'it works');
	await shot('claude-working');
	await says(0, '', 'done while it is looked at, it has none');
	await type('slow two');
	await says(0, 'working', 'it works again');
	await page.keyboard.press('Escape');
	await says(0, '', 'interrupted, it does not go on working');
	await page.keyboard.press('Control+U');
	await type('make a folder');
	await says(0, 'permission', 'it asks for a permission');
	await shot('claude-asks');
	await page.keyboard.press('Escape');
	await says(0, '', 'told no, it rests');
	await page.keyboard.press('Control+U');
	await type('slow three');
	await page.keyboard.press('Control+Shift+T');
	await says(0, 'working', 'it works in another tab');
	await says(0, 'done', 'and there it is done');
	await shot('claude-done');
} catch (error) {
	results.push({ name: 'the check itself', ok: false, error: String(error) });
} finally {
	await browser?.close().catch(() => undefined);
	try {
		execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], {
			stdio: 'ignore',
		});
	} catch {
		// it had ended
	}
	api.close();
	await sleep(1500);
	rmSync(root, {
		force: true,
		maxRetries: 10,
		recursive: true,
		retryDelay: 400,
	});
}

console.log(JSON.stringify(results, null, 2));
process.exit(results.every(({ ok }) => ok) ? 0 : 1);
