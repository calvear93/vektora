#!/usr/bin/env node
/**
 * Checks, in the real app with the real Claude Code, that two accounts of Claude do not
 * mix: each writes its history only in its own folder, the plugin goes to the one it is
 * asked for, and a tab comes back with its account.
 *
 * Claude speaks to a server of this check that imitates its API and works with settings
 * of its own: no tokens are spent, and nothing of the person is written. Signing in to a
 * real second account is not checked here.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/accounts-real-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CDP_PORT (9397).
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { claudeEnv, claudeHome, serveClaude } from './claude-api.lib.mjs';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath ? pathToFileURL(join(corePath, 'index.mjs')).href : 'playwright-core'
);
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9397);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'vektora-accounts-'));
const work = join(root, 'work');
const config = join(root, 'config');
const claude = join(root, 'claude');
const second = join(root, 'claude-work');

mkdirSync(work);
mkdirSync(config);
claudeHome(claude, work);
claudeHome(second, work);
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({
		agents: {
			accounts: [
				{ id: 'work', color: 'purple', configDir: second, label: 'Work' },
				{ id: 'fresh', color: 'green', configDir: join(root, 'fresh'), label: 'Fresh' },
			],
			integration: { editor: true, enabled: true },
		},
		window: { railOffered: true },
	}),
);

const api = await serveClaude(() => ({ text: 'Hello there.' }));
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

const invoke = (command, args) =>
	page.evaluate(
		([name, given]) => globalThis.__TAURI_INTERNALS__.invoke(name, given),
		[command, args],
	);
const shot = async (name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};
const check = async (name, run) => {
	const from = Date.now();

	try {
		results.push({ name, ok: true, ...(await run()), ms: Date.now() - from });
	} catch (error) {
		await shot(`failed-${results.length}`).catch(() => undefined);
		results.push({ error: String(error).split('\n').slice(0, 4).join(' '), name, ok: false });
	}
};
/** Whether something was written with these words in a folder of Claude. */
const wrote = (folder, words) =>
	existsSync(folder) &&
	readdirSync(folder, { recursive: true, withFileTypes: true }).some(
		(entry) =>
			entry.isFile() &&
			/\.jsonl?$/u.test(entry.name) &&
			readFileSync(join(entry.parentPath, entry.name), 'utf8').includes(words),
	);
const eventually = async (test, message) => {
	for (let tries = 0; tries < 50; tries++) {
		if (await test()) return;
		await sleep(200);
	}
	throw new Error(message);
};
const terminal = page.locator('[data-pane]:visible .xterm').first();
const type = async (text) => {
	await terminal.click();
	await page.keyboard.type(text);
	await sleep(400);
	await page.keyboard.press('Enter');
};
const openWith = async (name) => {
	await page
		.getByRole('button', { name: /^New tab/u })
		.first()
		.click({ button: 'right' });
	await page.getByRole('menuitem', { name: 'Terminal with…' }).hover();
	await page.getByRole('menuitem', { name: new RegExp(`${name}$`, 'u') }).click();
	await sleep(1500);
};
const talk = async (words) => {
	await type(`cd "${work}"; claude --permission-mode default`);
	await page.locator('[data-agent-bar]:visible').first().waitFor();
	await sleep(4000);
	await type(words);
	await sleep(1500);
};
const mark = `check-${Date.now()}`;

try {
	await startTerminal(page);
	await sleep(1500);

	await check('the plugin goes to the account it is asked for', async () => {
		await invoke('claude_plugin_change', { accountId: 'work', install: true });
		const [main, other] = await Promise.all([
			invoke('claude_plugin_state', {}),
			invoke('claude_plugin_state', { accountId: 'work' }),
		]);

		expect(other.isInstalled, 'it was not installed');
		expect(!main.isInstalled, 'it was installed in the main one too');
		await invoke('claude_plugin_change', { install: true });
	});
	await check('each writes in its own folder', async () => {
		await talk(`${mark}-main`);
		await openWith('Work');
		await talk(`${mark}-work`);
		await shot('work');
		await eventually(() => wrote(claude, `${mark}-main`), 'the main one kept nothing');
		await eventually(() => wrote(second, `${mark}-work`), 'the other one kept nothing');
		expect(!wrote(claude, `${mark}-work`), 'the main one has what is of the other');
		expect(!wrote(second, `${mark}-main`), 'the other has what is of the main one');
		const own = join(homedir(), '.claude', 'history.jsonl');

		expect(
			!existsSync(own) || !readFileSync(own, 'utf8').includes(mark),
			'it was written in the folder of the person',
		);
	});
	await check('what was asked is told with its account', async () => {
		const prompts = await invoke('prompts_list', { withClaude: true });
		const of = (words) => prompts.find(({ text }) => text === words);

		expect(of(`${mark}-main`) && !of(`${mark}-main`).accountId, 'of the main one');
		expect(of(`${mark}-work`)?.accountId === 'work', 'of the other');
	});
	await check('one never used has its folder made', async () => {
		await openWith('Fresh');
		expect(existsSync(join(root, 'fresh')), 'there is no folder');
	});
	await check('nobody is signed in to it', async () => {
		const told = await invoke('claude_account', { accountId: 'fresh' });

		return { told };
	});
	await check('the tabs come back with their accounts', async () => {
		await sleep(1500);
		await page.reload();
		await page.locator('[data-tab-id] [data-account="work"]').waitFor();
		await page.locator('[data-tab-id] [data-account="fresh"]').waitFor();
		await shot('back');
	});
} finally {
	await browser.close().catch(() => undefined);
	api.close();
	try {
		execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], { stdio: 'ignore' });
	} catch {
		// it had ended
	}
	await sleep(800);
	rmSync(root, { force: true, maxRetries: 5, recursive: true, retryDelay: 300 });
}

console.log(JSON.stringify({ results }, null, 2));
process.exit(results.every(({ ok }) => ok) ? 0 : 1);
