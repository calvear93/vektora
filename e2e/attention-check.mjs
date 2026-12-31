// @ts-check
/**
 * Checks, in the built app, that an agent the person is not looking at tells them it
 * needs them: the app is started by this script with settings of its own and a tool
 * made up for the check, which runs the hooks it is given as Claude Code would (a
 * prompt taken, then a notification with words for the person). The tab of the agent
 * must blink with those words kept, and stop once it is looked at.
 *
 * Nothing here spends tokens: no real AI tool is run. The notice of the system and
 * the sound are turned on, so the path that tells the system runs; whether the system
 * shows it is not something this check can see.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> node e2e/attention-check.mjs
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9339);
const SAID = 'May I run ls in this folder?';

if (!exe) throw new Error('VEKTORA_EXE says which app is checked');

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const configDir = mkdtempSync(join(tmpdir(), 'vektora-attention-'));
const tool = join(configDir, 'fake-tool.mjs');
const elsewhere = join(configDir, 'elsewhere');
const again = join(configDir, 'again');
const isWindows = process.platform === 'win32';
const command = join(configDir, isWindows ? 'fake-claude.cmd' : 'fake-claude');

// what stands for the AI tool: it runs the hooks of the settings it is given, as
// Claude Code does, and then waits as a session does
writeFileSync(
	tool,
	`import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const args = process.argv.slice(2);

if (args.includes('--version')) {
	console.log('0.0.0 (made up)');
	process.exit(0);
}

const { hooks } = JSON.parse(
	readFileSync(args[args.indexOf('--settings') + 1], 'utf8'),
);
const run = (event, input) =>
	execSync(hooks[event][0].hooks[0].command, {
		input: JSON.stringify({ hook_event_name: event, ...input }),
	});
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

console.log('made-up agent: working');
run('UserPromptSubmit', {});
// it asks once the check says the person is looking elsewhere
while (!existsSync(${JSON.stringify(elsewhere)})) await wait(200);
run('Notification', { message: ${JSON.stringify(SAID)} });
console.log('made-up agent: waiting');
// answered, it works a while and asks again, once the check says so
while (!existsSync(${JSON.stringify(again)})) await wait(200);
run('UserPromptSubmit', {});
await wait(3000);
run('Notification', { message: ${JSON.stringify(SAID)} });
setInterval(() => undefined, 1000);
`,
);
writeFileSync(
	command,
	isWindows
		? `@"${process.execPath}" "${tool}" %*\r\n`
		: `#!/bin/sh\nexec "${process.execPath}" "${tool}" "$@"\n`,
	{ mode: 0o755 },
);
writeFileSync(
	join(configDir, 'config.json'),
	JSON.stringify({
		agents: { alerts: { flash: true, notify: true, sound: true } },
		harnessRoots: [
			{ path: resolve('fixtures/harnesses'), pattern: 'AI.Harness.*' },
		],
		providers: [{ id: 'claude', command }],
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
const results = [];
const check = async (name, run) => {
	try {
		results.push({ name, ok: true, ...(await run()) });
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 2).join(' '),
			name,
			ok: false,
		});
	}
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

	page.setDefaultTimeout(30_000);
	await page.getByRole('tab').first().waitFor();

	let id;

	await check(
		'an agent that asks while another tab is looked at makes its tab blink',
		async () => {
			await page
				.getByRole('button', { name: 'Search or run a command' })
				.click();
			await page
				.getByRole('combobox', { name: 'Search' })
				.fill('Start Demo');
			// the harnesses are read as the app starts: the command is there once they are
			await page
				.getByRole('option', { name: /Start Demo/u })
				.first()
				.waitFor();
			await page.keyboard.press('Enter');

			const agentTab = page.locator('[data-tab-id][data-active]');

			await agentTab.locator('[data-figure]').waitFor();
			id = await agentTab.getAttribute('data-tab-id');
			// the person goes back to their terminal while the agent works
			await page.getByRole('tab').first().click();
			writeFileSync(elsewhere, '');
			await page
				.locator(`[data-tab-id="${id}"][data-attention="waiting"]`)
				.waitFor();

			// what the agent said came with its state, through the hook of the app
			const states = readdirSync(join(configDir, 'data', 'agents'))
				.filter((name) => name.endsWith('.state'))
				.map((name) =>
					readFileSync(
						join(configDir, 'data', 'agents', name),
						'utf8',
					),
				)
				.join('');

			if (!states.includes(`waiting:${SAID}`))
				throw new Error(
					`the words of the agent were not kept: ${states}`,
				);

			return { states: states.trim().split('\n') };
		},
	);

	await check('looking at the tab ends it', async () => {
		await page.locator(`[data-tab-id="${id}"]`).getByRole('tab').click();
		await page
			.locator(`[data-tab-id="${id}"]:not([data-attention])`)
			.waitFor();
	});

	await check(
		'with the window out of sight, the agent that asks is told to the system',
		async () => {
			// a window that is minimized is not the one in front: the task bar and
			// the notice of the system are asked for, as the settings of the check say
			// (another tab is looked at first: a page driven by a check always
			// believes it has the focus, so only the core knows better)
			await page.getByRole('tab').first().click();
			await page.getByRole('button', { name: 'Minimize' }).click();
			writeFileSync(again, '');
			await page
				.locator(`[data-tab-id="${id}"][data-attention="waiting"]`)
				.waitFor();
		},
	);
} finally {
	await browser?.close().catch(() => undefined);

	// only the app this check started is ended, with what it started
	if (app.exitCode === null)
		try {
			if (isWindows)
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

const failed = results.filter(({ ok }) => !ok).length;

console.log(JSON.stringify({ failed, results }, null, 2));
process.exit(failed ? 1 : 0);
