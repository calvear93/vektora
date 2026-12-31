// @ts-check
/**
 * Checks the scheduled tasks in the built app, which this script starts itself with
 * settings of its own: a tool made up for the check (a Node script that prints what
 * Claude Code would), a task run on request, a task that runs by itself every
 * minute, and the app left in the tray with no window, still running its tasks.
 * Nothing here spends tokens: no real AI tool is run.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/tasks-check.mjs [--shots <dir>]
 *
 * It takes some three minutes: a schedule is not faster than a minute. A tray icon
 * shows while it runs; the app it started is ended at the end.
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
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
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9335);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (!exe) throw new Error('VEKTORA_EXE says which app is checked');
if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// a server of this machine: what a run asks through the broker is seen here
const seen = [];
const server = createServer((request, response) => {
	seen.push(request.url);
	response.setHeader('content-type', 'application/json');
	response.end(JSON.stringify({ url: request.url }));
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

const configDir = mkdtempSync(join(tmpdir(), 'vektora-tasks-'));
const harness = join(configDir, 'harness');
const tool = join(configDir, 'fake-tool.mjs');
const history = join(configDir, 'data', 'runs', 'history.json');
const resumed = join(configDir, 'resumed.json');

mkdirSync(harness, { recursive: true });
// what stands for the AI tool: it says what it was started with, asks the broker one
// thing, and answers as Claude Code does with `--output-format stream-json`
writeFileSync(
	tool,
	`import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

// taken up again in a terminal: it says on which session and where, and waits as a
// session does
if (process.argv[2] === '--resume') {
	writeFileSync(
		${JSON.stringify(resumed)},
		JSON.stringify({ cwd: process.cwd(), session: process.argv[3] }),
	);
	console.log('made-up session taken up again');
	setInterval(() => undefined, 1000);
	await new Promise(() => undefined);
}

const [prompt, ...rest] = process.argv.slice(2);
const say = (event) => console.log(JSON.stringify(event));
let asked = 'nothing';

say({ type: 'system', subtype: 'init', session_id: 'check' });
say({
	type: 'assistant',
	message: { content: [{ type: 'text', text: 'Told: ' + prompt }] },
});

if (prompt.includes('ask')) {
	say({
		type: 'assistant',
		message: {
			content: [
				{ type: 'tool_use', name: 'Bash', input: { command: 'vektora http' } },
			],
		},
	});
	asked = execFileSync(
		process.env.VEKTORA_CLI,
		['http', 'GET', 'http://{{host}}/from-task'],
		{ encoding: 'utf8' },
	).split('\\n')[0];
}

say({
	type: 'result',
	is_error: false,
	result:
		'args=' + rest.join(' ') +
		' env=' + (process.env.VEKTORA_HTTP_ENV ?? '') +
		' asked=' + asked +
		' cwd=' + process.cwd(),
});
`,
);

const task = (change) => ({
	cron: '0 0 1 1 *',
	enabled: false,
	environment: '',
	harness,
	// nothing is shown on the desktop of who runs the check
	notify: false,
	permissionMode: '',
	providerId: 'claude',
	timeoutMinutes: 2,
	...change,
});

writeFileSync(
	join(configDir, 'config.json'),
	JSON.stringify({
		http: {
			activeEnvironment: 'dev',
			environments: [
				{ name: 'dev', variables: { host: 'dev.invalid' } },
				{
					name: 'qa',
					variables: { host: `127.0.0.1:${server.address().port}` },
				},
			],
		},
		providers: [
			{
				id: 'claude',
				command: process.execPath,
				detectArgs: ['--version'],
				headlessArgs: [tool, '{prompt}'],
				headlessParser: 'claude-stream-json',
				label: 'Fake tool',
				permissionArgs: ['--permission-mode', '{mode}'],
				resumeArgs: [tool, '--resume', '{session}'],
				// it is no Claude Code: it has no hooks to be given
				statusHooks: '',
			},
		],
		schedule: { keepInTray: true },
		tasks: [
			task({
				id: 'on-request',
				environment: 'qa',
				name: 'On request',
				permissionMode: 'plan',
				prompt: 'ask the broker',
			}),
			task({
				id: 'every-minute',
				cron: '* * * * *',
				enabled: true,
				name: 'Every minute',
				prompt: 'tick',
			}),
		],
	}),
);

const app = spawn(exe, [], {
	env: {
		...process.env,
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
		// the theme of the app is written in the folder of Claude: not in the one of the person
		CLAUDE_CONFIG_DIR: join(configDir, 'claude'),
		VEKTORA_CONFIG_DIR: configDir,
	},
	stdio: 'ignore',
});
const isAlive = () => app.exitCode === null && app.signalCode === null;
const runs = () =>
	existsSync(history) ? JSON.parse(readFileSync(history, 'utf8')) : [];
const scheduled = () =>
	runs().filter(
		(run) => run.taskId === 'every-minute' && run.trigger === 'schedule',
	);
/** Waits for something to hold, looking every second. */
const until = async (what, holds, seconds) => {
	for (let left = seconds; left > 0; left -= 1) {
		if (holds()) return;

		await sleep(1000);
	}

	throw new Error(`${what} did not happen in ${seconds} s`);
};

let browser;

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

	page.setDefaultTimeout(15_000);
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await check(
		'a task run on request tells the tool its prompt, its mode and its environment',
		async () => {
			await page.getByRole('tab').first().waitFor();
			await page
				.getByRole('button', { exact: true, name: 'Settings' })
				.click();

			const dialog = page.getByRole('dialog', { name: 'Settings' });

			await goToSetting(dialog, 'tasks');
			await dialog.getByText('Off', { exact: true }).waitFor();
			await dialog.getByText('Next:').waitFor();
			await shot('tasks-01-settings');
			await dialog
				.getByRole('button', { name: 'Run On request now' })
				.click();
			await page
				.getByRole('alertdialog')
				.getByRole('button', { name: 'Run now' })
				.click();

			const run = page
				.getByRole('dialog', { name: 'History of the tasks' })
				.getByRole('region', { name: 'Run On request now' });

			await run.getByText('Done', { exact: true }).waitFor();
			// what the tool said, the tool it used, and its answer
			await run.getByText('Told: ask the broker').waitFor();
			await run.getByText('→ Bash: vektora http').waitFor();
			await run
				.getByText('args=--permission-mode plan env=qa asked=HTTP 200')
				.waitFor();
			await shot('tasks-02-history');

			const [done] = runs().filter((one) => one.taskId === 'on-request');

			if (done?.status !== 'ok' || done.trigger !== 'manual')
				throw new Error(`the record says ${JSON.stringify(done)}`);
			if (!done.summary.includes(`cwd=${harness}`))
				throw new Error(`it ran in ${done.summary}`);
			if (!seen.includes('/from-task'))
				throw new Error('the broker was not asked in its environment');

			await page.keyboard.press('Escape');
			await page.keyboard.press('Escape');

			return { answer: done.summary.slice(0, 80) };
		},
	);

	await check(
		'a run that ended is gone on with in a terminal, on its session',
		async () => {
			// what the check before left open is closed first
			const settings = page.getByRole('dialog', { name: 'Settings' });

			// the key goes to the dialog itself: what had the focus may be gone
			if (await settings.isVisible()) await settings.press('Escape');

			await settings.waitFor({ state: 'hidden' });

			const tabs = await page.locator('[data-tab-id]').count();

			await page
				.getByRole('button', { name: 'Search or run a command' })
				.click();
			await page
				.getByRole('combobox', { name: 'Search' })
				.fill('Task history');
			await page.keyboard.press('Enter');

			const history = page.getByRole('dialog', {
				name: 'History of the tasks',
			});

			await history
				.getByRole('button', { name: 'Continue in a terminal' })
				.click();
			await history.waitFor({ state: 'hidden' });
			await until('the session in a tab', () => existsSync(resumed), 30);

			const taken = JSON.parse(readFileSync(resumed, 'utf8'));

			if (taken.session !== 'check' || taken.cwd !== harness)
				throw new Error(`it was taken up as ${JSON.stringify(taken)}`);
			if ((await page.locator('[data-tab-id]').count()) !== tabs + 1)
				throw new Error('the session has no tab of its own');

			await shot('tasks-03-continued');
			// its tab is closed: the checks that follow count on the first one
			await page.keyboard.press('Control+Shift+W');
			// the session still runs in it: the app asks before it ends it
			await page
				.getByRole('button', { exact: true, name: 'Close the pane' })
				.click();

			return taken;
		},
	);

	await check('a task that is on runs by itself when it is due', async () => {
		await until('a scheduled run', () => scheduled().length > 0, 90);
		await until(
			'the end of the scheduled run',
			() => scheduled().every((run) => run.status !== 'running'),
			30,
		);

		const [first] = scheduled();

		if (first.status !== 'ok' || !first.summary.includes('asked=nothing'))
			throw new Error(`the record says ${JSON.stringify(first)}`);
		// a task that is off did not run by itself
		if (
			runs().some(
				(run) =>
					run.taskId === 'on-request' && run.trigger === 'schedule',
			)
		)
			throw new Error('a task that is off ran by itself');

		return { startedAt: first.startedAt };
	});

	await check(
		'with its last window closed, the app stays in the tray and its tasks keep running',
		async () => {
			const before = scheduled().length;

			await page
				.getByRole('button', { exact: true, name: 'Close' })
				.click();
			// asked only when something runs in the window: answered when it is
			await page
				.getByRole('button', { exact: true, name: 'Close the window' })
				.click({ timeout: 2500 })
				.catch(() => undefined);
			await sleep(3000);

			if (!isAlive()) throw new Error('the app ended with its window');

			await until(
				'a run with no window',
				() => scheduled().length > before,
				90,
			);

			return { runs: scheduled().length };
		},
	);
} finally {
	await browser?.close().catch(() => undefined);

	// only the app this check started is ended, with what it started
	if (isAlive())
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

	server.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
