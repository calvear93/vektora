// @ts-check
/**
 * Checks, in the built app, that a terminal has the keyboard as it opens, and that
 * Shift+Enter writes another line without sending the first: in PowerShell, and in
 * Command Prompt, which has no more than one line, that it is an Enter.
 *
 * The app is started by this script, with settings of its own. With `--claude` it also
 * runs the real Claude Code in the folder VEKTORA_REAL_HARNESS names (one it already
 * trusts): two lines are written to it and never sent, so **no tokens are spent**, and
 * it is ended with Ctrl+C, which has to leave no notice behind.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/newline-real-check.mjs [--claude] [--shots <dir>]
 */
import { execFileSync, spawn } from 'node:child_process';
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
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9371);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (!exe) throw new Error('VEKTORA_EXE says which app is checked');
if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
const check = async (name, run) => {
	try {
		results.push({ name, ok: true, ...(await run()) });
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 3).join(' '),
			name,
			ok: false,
		});
	}
};
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

/** Runs the app on settings of its own, and what is asked of its page. */
const withApp = async (seed, run, { args = [], configDir, keeps = false }) => {
	if (seed)
		writeFileSync(join(configDir, 'config.json'), JSON.stringify(seed));

	const app = spawn(exe, args, {
		env: {
			...process.env,
			// the theme of the app is written in the folder of Claude: not in the one of the person
			CLAUDE_CONFIG_DIR: join(configDir, 'claude'),
			VEKTORA_CONFIG_DIR: configDir,
			WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
		},
		stdio: 'ignore',
	});
	let browser;

	try {
		for (let tries = 0; !browser; tries += 1)
			try {
				browser = await chromium.connectOverCDP(
					`http://127.0.0.1:${port}`,
				);
			} catch (error) {
				if (tries > 40) throw error;

				await sleep(500);
			}

		const page = browser
			.contexts()
			.flatMap((context) => context.pages())
			.find((candidate) => !candidate.url().startsWith('devtools://'));

		page.setDefaultTimeout(40_000);
		await startTerminal(page);
		await run(page);
	} finally {
		await browser?.close().catch(() => undefined);
		if (process.platform === 'win32')
			try {
				execFileSync(
					'taskkill',
					['/pid', String(app.pid), '/t', '/f'],
					{
						stdio: 'ignore',
					},
				);
			} catch {
				// it had ended already
			}
		else app.kill();
		await sleep(1500);
		// the web view lets go of its files a moment after it ends
		if (keeps) return;

		rmSync(configDir, {
			force: true,
			maxRetries: 10,
			recursive: true,
			retryDelay: 400,
		});
	}
};

const shot = async (page, name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};

const screenOf = (page) =>
	page.evaluate(() => Object.values(globalThis.__vektoraTerminals()).at(-1));
/** Waits for the terminal to show something; gives its screen. */
const shows = async (page, wanted, within = 15_000) => {
	for (const from = Date.now(); Date.now() - from < within;) {
		const now = await screenOf(page);

		if (wanted.test(now)) return now;

		await sleep(200);
	}

	throw new Error(`it shows ${(await screenOf(page)).trim().slice(-300)}`);
};

const shell = async (page, name) => {
	await page.getByRole('button', { name: 'Choose what to open' }).click();
	await page
		.getByRole('group', { name: 'Terminal' })
		.getByRole('menuitem', { exact: true, name })
		.click();
	await sleep(2500);
};
/** What a program printed: the lines that are its answer alone. */
const said = (text, word) =>
	text.split('\n').some((line) => line.trim() === word);

await withApp(
	{ window: { railOffered: true, tabs: 'side' } },
	async (page) => {
		await check('PowerShell: another line, not sent', async () => {
			await shell(page, 'PowerShell');
			// with no click on it
			await page.keyboard.type('echo first1');
			await page.keyboard.press('Shift+Enter');
			await page.keyboard.type('echo second2');

			const before = await shows(page, /echo second2/u);

			await shot(page, 'powershell');
			expect(!said(before, 'first1'), 'the first line was sent');
			await page.keyboard.press('Enter');
			await sleep(1500);

			const after = await screenOf(page);

			expect(
				said(after, 'first1') && said(after, 'second2'),
				`they did not run together: ${after.trim().slice(-300)}`,
			);
		});

		await check('Command Prompt: it is an Enter', async () => {
			await shell(page, 'Command Prompt');
			await page.keyboard.type('echo third3');
			await page.keyboard.press('Shift+Enter');
			await sleep(1500);
			expect(said(await screenOf(page), 'third3'), 'it did not run');
		});

		if (!process.argv.includes('--claude')) return;

		await check(
			'Claude Code: two lines, not sent, and a clean end',
			async () => {
				await shell(page, 'PowerShell');
				await page.keyboard.type(
					`cd '${process.env.VEKTORA_REAL_HARNESS}'; claude`,
				);
				await page.keyboard.press('Enter');
				await shows(page, /for shortcuts|Claude Code v/iu, 40_000);
				await sleep(4000);
				await page.keyboard.type('uno111');
				await page.keyboard.press('Shift+Enter');
				await page.keyboard.type('dos222');

				const text = await shows(page, /dos222/u);
				const lines = text.split('\n');
				const at = (word) =>
					lines.findIndex((line) => line.includes(word));

				await shot(page, 'claude');
				expect(
					at('dos222') === at('uno111') + 1,
					`they are at ${at('uno111')} and ${at('dos222')}`,
				);
				expect(!/esc to interrupt/iu.test(text), 'it was sent');

				const hasBar = await page
					.locator('[data-pane-frame]:visible [data-agent-bar]')
					.count();

				// once empties what is written, twice more ends it
				for (let times = 0; times < 3; times += 1) {
					await page.keyboard.press('Control+C');
					await sleep(400);
				}
				await sleep(4000);
				await shot(page, 'claude-ended');

				const notices = await page
					.locator(
						'[role="region"] > :is([role="status"], [role="alert"])',
					)
					.allTextContents();

				expect(
					notices.length === 0,
					`a notice is left: ${notices.join(' / ')}`,
				);
				await page.keyboard.type('echo back4');
				await page.keyboard.press('Enter');
				await sleep(1000);
				expect(
					said(await screenOf(page), 'back4'),
					'the shell is not back',
				);

				return { hasBar };
			},
		);
	},
	{ configDir: mkdtempSync(join(tmpdir(), 'vektora-line-')) },
);

console.log(JSON.stringify({ results }, null, 2));
if (results.some(({ ok }) => !ok)) process.exit(1);
