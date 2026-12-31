#!/usr/bin/env node
// @ts-check
/**
 * Checks, in the real app with the real Claude Code, that what Claude drew stays in its
 * rows when its terminal changes width: the lines of a file that changed fill the width,
 * and cut in two they leave a piece of their ground in the row that follows. And that what
 * a person writes then is in the box, not over it. And that the bar says the model of a
 * session that is taken up again, before anything is asked of it.
 *
 * Claude speaks to a server of this check that imitates its API and works with settings
 * of its own: nothing is sent, no tokens are spent, and nothing of the person is read or
 * written.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/claude-rows-real-check.mjs [--shots <dir>] [--full]
 *
 * `--full` has Claude use the whole screen, where it draws all of it again by itself.
 *
 * Env: VEKTORA_CDP_PORT (9399), TIMES (how many times the file is written, 40).
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
const root = mkdtempSync(join(tmpdir(), 'vektora-rows-'));
const work = join(root, 'AI.Harness.Demo');
const config = join(root, 'config');
const claude = join(root, 'claude');
const file = join(work, 'accesos.mac');

mkdirSync(work, { recursive: true });
mkdirSync(config);
writeFileSync(join(work, 'AGENTS.md'), '# Demo\n\nA harness to try.\n');
claudeHome(claude, work);
// it keeps its conversation in the terminal: in the other way it draws all of it again
writeFileSync(
	join(claude, 'settings.json'),
	JSON.stringify({ env: { DISABLE_AUTOUPDATER: '1' }, tui: process.argv.includes('--full') ? 'fullscreen' : 'default' }),
);
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({
		harnessRoots: [{ path: root, pattern: 'AI.Harness.*' }],
		// its rows are read from the page: the GPU leaves none there
		terminal: { renderer: 'dom' },
		window: { railOffered: true },
	}),
);

/** How many times the file is written: a conversation longer than the screen. */
const TIMES = Number(process.env.TIMES ?? 40);
const contentOf = (time) =>
	time % 2
		? ' quit'
		: Array.from(
				{ length: 14 },
				(_, at) => ` write "row ${at}",!`,
			).join('\n');
/** Columns taken from the terminal: what is drawn ends seven before its edge. */
const NARROW = 9;
let step = 0;
const api = await serveClaude(() =>
	step < TIMES
		? {
				input: { content: contentOf(step++), file_path: file },
				tool: 'Write',
			}
		: { text: 'It is done.' },
);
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

	const lines = () =>
		page.evaluate(() =>
			[
				...[...document.querySelectorAll('.xterm-rows')].findLast(
					(one) => one.getBoundingClientRect().width > 0,
				).children,
			].map((row) => row.textContent.replaceAll('\u00A0', ' ').trimEnd()),
		);
	const take = async (columns) => {
		await page.evaluate((inline) => {
			const holder = [...document.querySelectorAll('.xterm')].findLast(
				(one) => one.getBoundingClientRect().width > 0,
			).parentElement.parentElement;

			holder.style.boxSizing = 'border-box';
			holder.style.paddingInlineEnd = inline ? `${inline}px` : '';
		}, columns * 10);
	};
	const shoot = async (name) => {
		if (shots)
			await page.screenshot({ path: join(shots, `rows-${name}.png`) });
	};
	const isBoxWhole = (rows, text) => {
		const at = rows.findLastIndex((row) => row.includes(text));

		return (
			at > 0 &&
			rows[at].startsWith('❯') &&
			/^─+$/u.test(rows[at - 1]) &&
			/^─+$/u.test(rows[at + 1] ?? '') &&
			!/^─+$/u.test(rows[at + 2] ?? '')
		);
	};

	/** Every row the terminal holds, read as it is scrolled. */
	const history = async () => {
		const box = await page
			.locator('[data-pane]:visible .xterm-screen')
			.last()
			.boundingBox();
		const seen = [];

		await page.mouse.move(box.x + 60, box.y + 100);
		for (let up = 0; up < 8; up++) {
			seen.unshift(await lines());
			await page.mouse.wheel(0, -500);
			await sleep(180);
		}
		await page.mouse.wheel(0, 20_000);
		await sleep(250);

		return seen;
	};
	/** The rows with only a piece of the ground of the one before, by their screens. */
	const cut = (screens) =>
		screens.filter((rows) => {
			const at = rows
				.map((row, index) =>
					/write "row \d+"/u.test(row) ? index : -1,
				)
				.filter((index) => index !== -1);

			return at.some(
				(index, n) => n > 0 && index === at[n - 1] + 2,
			);
		}).length;
	const start = async (more = '') => {
		await page.keyboard.type(
			`claude --permission-mode acceptEdits ${more}`,
		);
		await page.keyboard.press('Enter');
	};
	const look = async (name) => {
		await sleep(500);
		await page.keyboard.type('alpha one two', { delay: 5 });
		await sleep(150);

		const early = await lines();

		await sleep(700);

		const late = await lines();

		await shoot(String(results.length));

		const cuts = cut(await history());
		const ok =
			cuts === 0 &&
			isBoxWhole(early, 'alpha one two') &&
			isBoxWhole(late, 'alpha one two');

		results.push({
			name,
			ok,
			cuts,
			boxEarly: isBoxWhole(early, 'alpha one two'),
			boxLate: isBoxWhole(late, 'alpha one two'),
			...(ok ? {} : { late: late.map((row) => row.slice(0, 70)) }),
		});
		await page.keyboard.press('Control+U');
		await sleep(200);
	};

	await startTerminal(page);
	await page.evaluate(() =>
		/** @type {any} */ (window).__TAURI_INTERNALS__.invoke(
			'claude_plugin_change',
			{ install: true },
		),
	);
	await sleep(500);
	await page.locator('[data-pane]:visible .xterm-screen').last().click();
	await page.keyboard.type(`cd "${work}"`);
	await page.keyboard.press('Enter');
	await start();
	await sleep(4500);
	await page.keyboard.type('go', { delay: 5 });
	await page.keyboard.press('Enter');
	await sleep(6000);

	await look('a long conversation');
	await take(NARROW);
	await look('narrower');
	await take(0);
	await look('wider again');

	for (const wait of [700, 1300, 2200]) {
		await page.keyboard.press('Control+C');
		await sleep(150);
		await page.keyboard.press('Control+C');
		await sleep(1200);
		await take(0);
		// the way it starts says it nowhere else: its settings have another one
		await start('--continue');
		await sleep(wait);
		if (wait === 700) {
			// before anything is written to it: how it starts is all that says it
			await sleep(2500);
			const chip = page.locator('[data-agent-bar] button[data-model]');
			const model = await chip
				.getAttribute('data-model', { timeout: 4000 })
				.catch(() => null);

			results.push({
				name: 'taken up again, the bar says its model',
				ok: model === 'opus',
				model,
			});
		}
		await take(NARROW);
		await sleep(3200);
		await look(`taken up again, narrower after ${wait} ms`);
	}
} catch (error) {
	results.push({ name: 'the check itself', ok: false, error: String(error) });
} finally {
	await browser?.close().catch(() => undefined);
	api.close();
	try {
		execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], {
			stdio: 'ignore',
		});
	} catch {
		// it had ended
	}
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
