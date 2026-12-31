#!/usr/bin/env node
// @ts-check
/**
 * Checks, with the built app and the real Claude Code but no tokens
 * (`claude-api.lib.mjs`), the connection of the sessions opened by hand: a plugin that
 * was turned off is told in the status bar, put right from there, and a session opened
 * then in a terminal reaches the app. Also, that an agent enters in the mode of its
 * harness, over the one Claude is set to. Claude and the app have folders of their own.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/claude-link-real-check.mjs [--shots <dir>]
 */
import { execFile, spawn } from 'node:child_process';
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { claudeEnv, claudeHome, serveClaude } from './claude-api.lib.mjs';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9398);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'vektora-link-'));
const work = join(root, 'AI.Harness.Demo');
const config = join(root, 'config');
const claude = join(root, 'claude');

mkdirSync(work);
mkdirSync(config);
writeFileSync(join(work, 'AGENTS.md'), '# Demo\n\nA harness to try.\n');
claudeHome(claude, work);

// what Claude is set to in general is not what the harness enters in
const own = JSON.parse(readFileSync(join(claude, 'settings.json'), 'utf8'));

writeFileSync(
	join(claude, 'settings.json'),
	JSON.stringify({ ...own, permissions: { defaultMode: 'acceptEdits' } }),
);
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({
		harnessRoots: [{ path: root, pattern: 'AI.Harness.*' }],
		// well, it is only in the bar when it is asked for
		window: { railOffered: true, statusBar: { claude: 'always' } },
		agents: {
			access: { [work.replaceAll('\\', '/')]: { mode: 'plan' } },
			integration: { enabled: true },
		},
	}),
);

const api = await serveClaude(() => ({ text: 'Hello' }));
const env = { ...process.env, ...claudeEnv(api.url, claude) };

for (const name of Object.keys(env))
	if (/^VEKTORA_(?:PANE|KEY|PORT|LINK)|^CLAUDE_CODE_SSE_PORT$/u.test(name))
		delete env[name];

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const plugin = async (...words) =>
	(await promisify(execFile)('claude', ['plugin', ...words], { env })).stdout;
const app = spawn(process.env.VEKTORA_EXE, [work], {
	stdio: 'ignore',
	env: {
		...env,
		VEKTORA_CONFIG_DIR: config,
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
	},
});
const results = [];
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

	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const check = async (name, run) => {
		try {
			results.push({ name, ok: true, ...(await run()) });
		} catch (error) {
			await shot(`failed-${results.length}`).catch(() => undefined);
			results.push({
				error: String(error).split('\n').slice(0, 5).join(' '),
				name,
				ok: false,
			});
		}
	};
	const link = page.locator('[data-claude-link]');
	const is = (state) =>
		page.locator(`[data-claude-link="${state}"]`).waitFor();
	const panel = page.getByRole('dialog').filter({
		has: page.locator('[data-shell-link]'),
	});

	await startTerminal(page);

	await check('no plugin was installed, and it is from the bar', async () => {
		await is('absent');
		await link.click();
		await panel
			.getByRole('button', { name: /^(?:Install|Instalar)$/u })
			.click();
		await is('ready');
		await shot('01-ready');

		const [found] = JSON.parse(await plugin('list', '--json')).filter(
			({ id }) => id === 'vektora@vektora',
		);

		if (!found?.enabled) throw new Error(JSON.stringify(found));
	});

	await check('one turned off outside is told, and put right', async () => {
		await plugin('disable', 'vektora@vektora');
		await panel.getByRole('button', { name: /again|Volver/u }).click();
		await is('broken');
		await shot('02-broken');
		await panel
			.getByRole('button', { name: /^(?:Repair|Reparar)$/u })
			.click();
		await is('ready');
		await page.locator('[data-shell-link="linked"]').waitFor();
		await page.keyboard.press('Escape');
	});

	await check('a session opened by hand reaches the app', async () => {
		await page.locator('[data-pane]:visible .xterm').first().click();
		await page.keyboard.type('claude');
		await page.keyboard.press('Enter');
		await page.waitForFunction(
			() => localStorage.getItem('vektora.claude.proven')?.length > 2,
			undefined,
			{ timeout: 40_000 },
		);
		await link.click();
		await sleep(400);
		await shot('03-told');
		await page.keyboard.press('Escape');

		return {
			version: await page.evaluate(() =>
				localStorage.getItem('vektora.claude.proven'),
			),
		};
	});

	await check('an agent enters in the mode of its harness', async () => {
		await page.keyboard.press('Control+Shift+K');
		await page.getByRole('combobox').last().fill('Demo');
		await page
			.getByRole('option', { name: /(?:Start|Iniciar) .*Demo/u })
			.first()
			.click();

		const bar = page.locator('[data-agent-bar]:visible');

		await bar
			.getByRole('button', { name: /Plan/u })
			.waitFor({ timeout: 40_000 });

		// what the tool itself says once it is asked something, after what it may ask
		// by itself as it opens
		const terminal = page.locator('[data-pane]:visible .xterm').first();
		const before = api.turns.length;

		await sleep(3000);
		await terminal.click();
		await page.keyboard.press('Escape');
		await sleep(800);
		await page.keyboard.type('hello');
		await sleep(400);
		await page.keyboard.press('Enter');
		for (let tries = 0; api.turns.length === before; tries++) {
			if (tries > 100) throw new Error('nothing was asked');
			await sleep(200);
		}
		await sleep(1500);
		await shot('04-plan');
		await bar.getByRole('button', { name: /Plan/u }).waitFor();

		const said = await page.evaluate(() =>
			Object.values(globalThis.__vektoraTerminals()).join('\n'),
		);

		if (!/plan mode on/iu.test(said)) throw new Error(said.slice(-400));
	});
} catch (error) {
	results.push({ error: String(error), name: 'the app', ok: false });
} finally {
	await browser?.close().catch(() => undefined);
	app.kill();
	api.close();
	await sleep(1500);
	try {
		rmSync(root, {
			force: true,
			maxRetries: 8,
			recursive: true,
			retryDelay: 400,
		});
	} catch (error) {
		console.error('left behind:', root, String(error));
	}
}

console.log(JSON.stringify(results, null, 2));
process.exit(results.length > 0 && results.every(({ ok }) => ok) ? 0 : 1);
