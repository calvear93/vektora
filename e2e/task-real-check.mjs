// @ts-check
/**
 * Runs one scheduled task with the real Claude Code, in the built app, which this
 * script starts itself with settings of its own. **It uses your login and spends
 * tokens**: run it by hand. It is kept small on purpose: the cheapest model, one turn,
 * an empty folder for a harness, the mode that only reads, and three minutes at most.
 * The run is then continued in a terminal, which shows what was said and asks the
 * tool for nothing more.
 *
 * Env: VEKTORA_REAL_DIR, a folder the tool already trusts, taken as the harness (the tool
 * trusts a folder, not what is under it). In a folder it has not seen the tool asks
 * whether to trust it, which is for the person to answer: the check stops there.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/task-real-check.mjs [--model haiku]
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { goToSetting, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9336);
const modelFlag = process.argv.indexOf('--model');
const model = modelFlag === -1 ? 'haiku' : process.argv[modelFlag + 1];
const WORD = 'vektora-task-ok';

if (!exe) throw new Error('VEKTORA_EXE says which app is checked');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const configDir = mkdtempSync(join(tmpdir(), 'vektora-real-task-'));
const harness = process.env.VEKTORA_REAL_DIR ?? join(configDir, 'harness');
const history = join(configDir, 'data', 'runs', 'history.json');

mkdirSync(harness, { recursive: true });
writeFileSync(
	join(configDir, 'config.json'),
	JSON.stringify({
		// it needs the account of the person, so it runs in their folder of Claude: no theme is
		// written there
		agents: { look: { followTheme: false } },
		providers: [
			{
				id: 'claude',
				// the session that continues the run, as cheap as the run
				interactiveArgs: ['--model', model, '--effort', 'low'],
				// the tool as the app ships it, held to one turn of the cheapest model
				headlessArgs: [
					'-p',
					'{prompt}',
					'--output-format',
					'stream-json',
					'--verbose',
					'--model',
					model,
					'--effort',
					'low',
					'--max-turns',
					'1',
				],
			},
		],
		tasks: [
			{
				id: 'real',
				cron: '0 0 1 1 *',
				enabled: false,
				harness,
				name: 'Real task',
				notify: false,
				permissionMode: 'plan',
				prompt: `Reply with exactly this and nothing else: ${WORD}`,
				providerId: 'claude',
				timeoutMinutes: 3,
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
const runs = () =>
	existsSync(history) ? JSON.parse(readFileSync(history, 'utf8')) : [];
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

	page.setDefaultTimeout(20_000);
	await page.getByRole('tab').first().waitFor();
	await page.getByRole('button', { exact: true, name: 'Settings' }).click();

	const dialog = page.getByRole('dialog', { name: 'Settings' });

	await goToSetting(dialog, 'tasks');
	await dialog.getByRole('button', { name: 'Run Real task now' }).click();
	await page
		.getByRole('alertdialog')
		.getByRole('button', { name: 'Run now' })
		.click();

	const started = Date.now();

	while (Date.now() - started < 200_000) {
		const [run] = runs();

		if (run && run.status !== 'running') break;

		await sleep(1000);
	}

	const [run] = runs();
	const shown = await page
		.getByRole('dialog', { name: 'History of the tasks' })
		.getByRole('region', { name: 'Run Real task now' })
		.innerText()
		.catch((error) => `the history could not be read: ${error}`);

	// the run is taken up in a terminal: the tool shows what was said in it
	let continued = 'the run did not end well';

	if (run?.status === 'ok') {
		const tabs = await page.locator('[data-tab-id]').count();
		const screen = () =>
			page.evaluate(() =>
				Object.values(globalThis.__vektoraTerminals()).join('\n'),
			);

		await page
			.getByRole('dialog', { name: 'History of the tasks' })
			.getByRole('button', { name: 'Continue in a terminal' })
			.click();
		continued = 'the tool showed nothing of the run';

		for (const from = Date.now(); Date.now() - from < 60_000;) {
			const text = await screen();

			if (/trust this/iu.test(text)) {
				continued = 'the tool asks whether to trust the folder';
				break;
			}
			if (text.includes(WORD)) {
				continued =
					(await page.locator('[data-tab-id]').count()) === tabs + 1
						? 'ok'
						: 'what was said is shown, but in no tab of its own';
				break;
			}

			await sleep(500);
		}
	}

	result = {
		continued,
		model,
		ok:
			run?.status === 'ok' &&
			run.summary.includes(WORD) &&
			continued === 'ok',
		seconds: Math.round((Date.now() - started) / 1000),
		shown: shown.slice(0, 400),
		status: run?.status,
		summary: run?.summary.slice(0, 400),
	};
} finally {
	await browser?.close().catch(() => undefined);

	// only the app this check started is ended, with what it started
	if (app.exitCode === null)
		try {
			if (process.platform === 'win32')
				execFileSync(
					'taskkill',
					['/pid', String(app.pid), '/t', '/f'],
					{
						stdio: 'ignore',
					},
				);
			else app.kill();
		} catch {
			// it ended by itself meanwhile
		}
}

console.log(JSON.stringify(result, null, 2));
process.exit(result?.ok ? 0 : 1);
