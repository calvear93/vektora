// @ts-check
/**
 * Checks, with the real Claude Code, that an agent which asks for a permission while
 * another tab is looked at is told to the person: its tab blinks, with what it asks.
 * The app is started by this script, with settings of its own. **It uses your login
 * and spends tokens**: run it by hand. It is kept small: the cheapest model at low
 * effort, one request, and the permission it asks for is refused.
 *
 * The agent is started from the demo harness of this repository, or from the folder
 * VEKTORA_REAL_DIR names, taken as a harness. In a folder the tool has not seen it asks
 * whether to trust it, which is for the person to answer: the check stops there.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/attention-real-check.mjs [--model haiku] [--shots <dir>]
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9341);
const modelFlag = process.argv.indexOf('--model');
const model = modelFlag === -1 ? 'haiku' : process.argv[modelFlag + 1];
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];
const MARK = 'vektora-alert-check';
// a command that changes nothing, and that no list of allowed commands is likely to hold
const ASKED = `Run this exact shell command and nothing else: node -e "console.log('${MARK}')"`;

if (!exe) throw new Error('VEKTORA_EXE says which app is checked');
if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const configDir = mkdtempSync(join(tmpdir(), 'vektora-attention-real-'));
const trusted =
	process.env.VEKTORA_REAL_DIR && resolve(process.env.VEKTORA_REAL_DIR);

writeFileSync(
	join(configDir, 'config.json'),
	JSON.stringify({
		// the notice of the system and the sound are left off: only the tab is read
		// it needs the account of the person, so it runs in their folder of Claude: no theme is
		// written there
		agents: {
			alerts: { flash: true, notify: false, sound: false },
			look: { followTheme: false },
		},
		harnessRoots: [
			trusted
				? { path: dirname(trusted), pattern: basename(trusted) }
				: {
						path: resolve('fixtures/harnesses'),
						pattern: 'AI.Harness.*',
					},
		],
		providers: [
			{
				id: 'claude',
				// the mode that asks before it runs something, whatever the person's own is
				interactiveArgs: [
					'--model',
					model,
					'--effort',
					'low',
					'--permission-mode',
					'default',
				],
			},
		],
	}),
);

const app = spawn(exe, [], {
	env: {
		...process.env,
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
		VEKTORA_CONFIG_DIR: configDir,
	},
	stdio: 'ignore',
});
let browser;
let result;

try {
	for (let tries = 0; !browser; tries += 1)
		try {
			browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
		} catch (error) {
			if (tries > 40) throw error;

			await sleep(500);
		}

	const page = browser
		.contexts()
		.flatMap((context) => context.pages())
		.find((candidate) => !candidate.url().startsWith('devtools://'));

	await startTerminal(page);
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const screen = () =>
		page.evaluate(() =>
			Object.values(globalThis.__vektoraTerminals()).join('\n'),
		);
	const states = () =>
		readdirSync(join(configDir, 'data', 'agents'))
			.filter((name) => name.endsWith('.state'))
			.map((name) =>
				readFileSync(join(configDir, 'data', 'agents', name), 'utf8'),
			)
			.join('');

	page.setDefaultTimeout(30_000);
	await page.getByRole('tab').first().waitFor();
	await page.getByRole('button', { name: 'Search or run a command' }).click();
	// the one harness of these settings
	await page.getByRole('combobox', { name: 'Search' }).fill('Start ');
	await page
		.getByRole('option', { name: /^Start /u })
		.first()
		.waitFor();
	await page.keyboard.press('Enter');
	await page
		.getByRole('dialog', { name: /Search/u })
		.waitFor({ state: 'hidden' });

	const agentTab = page.locator('[data-tab-id][data-active]');

	await agentTab.locator('[data-figure]').waitFor();

	const id = await agentTab.getAttribute('data-tab-id');
	let stoppedAt = '';

	// the tool draws its prompt, or asks whether the folder is trusted
	for (const from = Date.now(); Date.now() - from < 60_000;) {
		const text = await screen();

		if (/trust this/iu.test(text)) {
			stoppedAt = 'the tool asks whether to trust the folder';
			break;
		}
		// the words of the tool itself: a shell beside it has a prompt of its own
		if (/for shortcuts|Claude Code v/iu.test(text)) break;

		await sleep(500);
	}

	await shot('attention-real-01-started');

	if (stoppedAt) result = { model, ok: false, stoppedAt };
	else {
		await sleep(1500);
		// the keys go to the terminal of the agent, not to what opened it
		await page.locator('[data-pane] .xterm').last().click();
		await page.keyboard.type(ASKED);
		// what comes at once is one paste to the tool, with its Enter in it
		await sleep(800);
		await page.keyboard.press('Enter');
		// the person goes back to their terminal while the agent works
		await page.getByRole('tab').first().click();

		const waiting = page.locator(
			`[data-tab-id="${id}"][data-attention="waiting"]`,
		);
		const blinked = await waiting
			.waitFor({ timeout: 120_000 })
			.then(() => true)
			.catch(() => false);
		const kept = states();

		await shot('attention-real-02-asked');
		// looking at the tab ends it; what was asked for is refused
		await page.locator(`[data-tab-id="${id}"]`).getByRole('tab').click();

		const ended = await page
			.locator(`[data-tab-id="${id}"]:not([data-attention])`)
			.waitFor()
			.then(() => true)
			.catch(() => false);
		const asked = await screen();

		await page.keyboard.press('Escape');
		await sleep(1500);
		await shot('attention-real-03-refused');

		result = {
			blinked,
			ended,
			model,
			ok: blinked && ended && kept.includes('waiting:'),
			// had the command been run, its answer would be a line of its own
			ran: asked.split('\n').some((line) => line.trim() === MARK),
			states: kept.split('\n').filter(Boolean).slice(-3),
		};
	}
} finally {
	await browser?.close().catch(() => undefined);

	// only the app this check started is ended, with what it started
	if (app.exitCode === null)
		try {
			if (process.platform === 'win32')
				execFileSync(
					'taskkill',
					['/pid', String(app.pid), '/t', '/f'],
					{ stdio: 'ignore' },
				);
			else app.kill();
		} catch {
			// it ended by itself meanwhile
		}
}

console.log(JSON.stringify(result, null, 2));
process.exit(result?.ok ? 0 : 1);
