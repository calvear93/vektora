#!/usr/bin/env node
/**
 * Checks, in the real app with the real Claude Code, a command it leaves in the
 * background: it is counted in the bar, what it writes is followed, and it is told to have
 * ended when it does. Claude talks to a server of this check and has a folder of settings
 * of its own: no tokens are spent.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/claude-jobs-real-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CDP_PORT (9438).
 */
import { execFileSync, spawn } from 'node:child_process';
import {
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
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9438);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const root = mkdtempSync(join(tmpdir(), 'vektora-jobs-'));
const config = join(root, 'config');
const home = join(root, 'claude');
const project = join(root, 'project');
const results = [];

mkdirSync(config);
mkdirSync(project);
claudeHome(home, project);
execFileSync('git', ['init', '-q'], { cwd: project });
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({
		agents: { integration: { cards: true, enabled: true } },
		window: { railOffered: true },
	}),
);

const api = await serveClaude(({ result, text }) =>
	text.includes('start it') && !result
		? {
				input: {
					command:
						'for i in $(seq 1 14); do echo tick $i; sleep 1; done',
					description: 'Count slowly',
					run_in_background: true,
				},
				tool: 'Bash',
			}
		: { text: 'Said.' },
);

writeFileSync(
	join(home, 'settings.json'),
	JSON.stringify({
		env: { DISABLE_AUTOUPDATER: '1' },
		permissions: { allow: ['Bash'], defaultMode: 'default' },
	}),
);
const env = { ...process.env };

for (const name of Object.keys(env))
	if (/^VEKTORA_|^CLAUDE/u.test(name)) delete env[name];

Object.assign(env, claudeEnv(api.url, home));

const app = spawn(process.env.VEKTORA_EXE ?? '', [], {
	env: {
		...env,
		VEKTORA_CONFIG_DIR: config,
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-features=CalculateNativeWinOcclusion`,
	},
	stdio: 'ignore',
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

	page.setDefaultTimeout(8000);

	const button = page.locator('[data-agent-bar]:visible [data-jobs]');
	const panel = page.getByRole('dialog', { name: 'Background jobs' });
	const output = panel.getByLabel('What it wrote');
	const written = () =>
		page.evaluate(() =>
			Object.values(globalThis.__vektoraTerminals()).join('\n'),
		);
	const until = async (what, isSo) => {
		for (let tries = 0; tries < 60; tries++) {
			if (await isSo()) return;
			await sleep(100);
		}
		throw new Error(what);
	};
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
				error: String(error).split('\n').slice(0, 4).join(' / '),
				name,
				ok: false,
				screen: (await written()).split('\n').slice(-26),
			});
		}
	};
	const type = async (text) => {
		await page.keyboard.type(text, { delay: 15 });
		await sleep(300);
		await page.keyboard.press('Enter');
	};

	await startTerminal(page);
	await sleep(2000);
	await page.locator('[data-pane]:visible .xterm-screen').last().click();
	await type(`cd "${project}"`);
	await sleep(500);
	// an agent of the app tells of what it runs with no plugin
	await page.getByRole('tab').first().click({ button: 'right' });
	await page.getByRole('menuitem', { name: 'Open Claude here' }).click();
	await until('Claude did not start', async () =>
		/Claude Code v/u.test(await written()),
	);
	await sleep(2500);

	await check('a command left running is counted', async () => {
		await type('start it');
		await button.waitFor({ timeout: 15_000 });
		if ((await button.getAttribute('data-jobs')) !== '1')
			throw new Error('it does not count one');
	});

	await check('what Claude says of it opens the list, with Ctrl', async () => {
		await until('Claude does not say it', async () =>
			/· 1 shell(?: ·|\s*$)/mu.test(await written()),
		);

		const at = await page.evaluate(() => {
			const pane = [...document.querySelectorAll('[data-pane]')].findLast(
				(one) => one.checkVisibility(),
			);
			const row = [...pane.querySelectorAll('.xterm-rows > div')].findLast(
				({ textContent }) => /· 1 shell/u.test(textContent),
			);
			const { height, left, top } = row.getBoundingClientRect();
			const { width } = pane
				.querySelector('.xterm-screen')
				.getBoundingClientRect();
			const cell =
				width /
				Math.max(
					...[...pane.querySelectorAll('.xterm-rows > div')].map(
						({ textContent }) => textContent.length,
					),
				);

			return {
				x: left + (row.textContent.indexOf('1 shell') + 3) * cell,
				y: top + height / 2,
			};
		});

		await page.mouse.move(at.x - 3, at.y);
		await page.mouse.move(at.x, at.y);
		await sleep(300);
		await page.mouse.click(at.x, at.y);
		await panel.waitFor();
		await sleep(500);
		// Claude hears the pointer as well: its own list is not opened behind
		if (/to go back|to close/u.test(await written()))
			throw new Error('the list of Claude opened too');
	});

	await check('what it writes is followed', async () => {
		if (!(await panel.isVisible())) await button.click();
		await panel.getByText('for i in $(seq 1 14)').waitFor();
		await output.getByText(/tick 2/u).waitFor();

		const before = (await output.innerText()).length;

		await until(
			'it does not grow',
			async () => (await output.innerText()).length > before,
		);
		await shot('1-running');
	});

	await check('it is told that it ended, by itself', async () => {
		await panel
			.getByRole('region', { name: 'Ended' })
			.getByText('Count slowly')
			.waitFor({ timeout: 25_000 });
		await output.getByText(/tick 14/u).waitFor();
		await shot('2-ended');
	});
} finally {
	await browser?.close().catch(() => undefined);
	try {
		execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], {
			stdio: 'ignore',
		});
	} catch {
		// it was closed already
	}
	api.close();
	await sleep(1000);
	rmSync(root, {
		force: true,
		maxRetries: 5,
		recursive: true,
		retryDelay: 300,
	});
}

console.log(JSON.stringify(results, null, 2));
process.exit(results.length > 0 && results.every(({ ok }) => ok) ? 0 : 1);
