// @ts-check
/**
 * Checks, in the built app, that a commit message is asked of the agent that is open
 * instead of a new session: the request is typed in its terminal, the agent answers
 * with the message between two marks, the hook that tells its turn ended hands it to
 * the app, and the box of the git panel is filled. The agent runs nothing for it, so
 * it works whatever the mode it asks for permissions in. Nothing is committed.
 *
 * The app is started by this script with settings of its own, on a repository made
 * for the check. By default the agent is a tool made up for it, which runs the hooks
 * it is given as Claude Code would: **nothing spends tokens**.
 *
 * With `--real` the agent is the real Claude Code. **It uses your login and spends
 * tokens**: run it by hand. It is kept small: the cheapest model at low effort, one
 * short turn and one message. The agent is started in the folder VEKTORA_REAL_HARNESS
 * names, taken as a harness: a folder of a repository the tool already trusts, with
 * something staged. Whether to trust a folder is for the person to answer, and the
 * check stops there if it is asked. The repository is left as it was found: nothing
 * is staged, committed or written by this check.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/commit-real-check.mjs [--real] [--model haiku] [--shots <dir>]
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
const isReal = process.argv.includes('--real');
const modelFlag = process.argv.indexOf('--model');
const model = modelFlag === -1 ? 'haiku' : process.argv[modelFlag + 1];
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];
const isWindows = process.platform === 'win32';

/** The first line of a message in the standard: `type(scope) emoji: summary`. */
const STANDARD = /^[a-z]+(?:\([^()\n]+\))? \S+: \S.*$/u;
const HANDED = 'feat(app) ✨: add the greeting';
const BODY = 'Asked of the agent that was open.';

if (!exe) throw new Error('VEKTORA_EXE says which app is checked');
if (isReal && !process.env.VEKTORA_REAL_HARNESS)
	throw new Error('VEKTORA_REAL_HARNESS says where the agent is started');
if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const configDir = mkdtempSync(join(tmpdir(), 'vektora-commit-'));
// where the agent works: a folder of a repository of the person, or one made here
const harness = isReal
	? resolve(process.env.VEKTORA_REAL_HARNESS ?? '')
	: join(configDir, 'greeter');
const calls = join(configDir, 'calls');
const tool = join(configDir, 'fake-tool.mjs');
const command = join(configDir, isWindows ? 'fake-claude.cmd' : 'fake-claude');
const git = (...args) =>
	execFileSync('git', args, { cwd: harness, encoding: 'utf8' }).trim();
/** The commit the repository is on; nothing when it has none yet. */
const head = () => {
	try {
		return git('rev-parse', '--verify', '--quiet', 'HEAD');
	} catch {
		return '';
	}
};

mkdirSync(calls);

if (!isReal) {
	mkdirSync(harness, { recursive: true });
	git('init', '--quiet');
	writeFileSync(
		join(harness, 'greet.js'),
		"export const greet = (name) => 'Hello, ' + name;\n",
	);
	git('add', 'greet.js');
}

const before = { head: head(), staged: git('diff', '--staged', '--name-only') };

if (!before.staged) throw new Error('nothing is staged in the repository');

// what stands for the AI tool: it runs the hooks of the settings it is given, ends a
// turn with a message nobody asked for, and then one when it is asked in its terminal
writeFileSync(
	tool,
	`import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);

if (args.includes('--version')) {
	console.log('0.0.0 (made up)');
	process.exit(0);
}

const settings = args.indexOf('--settings');
const hooks =
	settings === -1
		? {}
		: JSON.parse(readFileSync(args[settings + 1], 'utf8')).hooks;
// a hook is given what Claude Code gives it: the end of a turn, what was last said
const hook = (event, more = {}) => {
	const run = hooks[event]?.[0]?.hooks[0].command;

	if (run)
		execSync(run, {
			input: JSON.stringify({ hook_event_name: event, ...more }),
		});
};
const marked = (text) => '<commit-message>\\n' + text + '\\n</commit-message>';

writeFileSync(
	join(${JSON.stringify(calls)}, 'agent.json'),
	JSON.stringify({ args, cwd: process.cwd() }),
);
console.log('made-up agent: ready');
hook('Stop', {
	last_assistant_message: marked('chore 🔧: nobody asked for this'),
});

let typed = '';

process.stdin.on('data', (data) => {
	typed += String(data);

	if (!/[\\r\\n]/u.test(typed)) return;

	const asked = typed;

	typed = '';
	if (!asked.includes('<commit-message>')) return;

	hook('UserPromptSubmit');
	writeFileSync(join(${JSON.stringify(calls)}, 'asked.txt'), asked);
	console.log('made-up agent: wrote the message');
	hook('Stop', {
		last_assistant_message:
			'Here it is: ' + marked(${JSON.stringify(HANDED)} + '\\n\\n' + ${JSON.stringify(BODY)}),
	});
});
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
		agents: { alerts: { flash: false, notify: false, sound: false } },
		// the repository is taken as a harness: its agent works in it
		harnessRoots: [{ path: dirname(harness), pattern: basename(harness) }],
		providers: [
			isReal
				? {
						id: 'claude',
						interactiveArgs: ['--model', model, '--effort', 'low'],
					}
				: { id: 'claude', command },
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
let browser;
let stoppedAt = '';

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

	page.setDefaultTimeout(isReal ? 120_000 : 40_000);
	await startTerminal(page);

	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const screen = () =>
		page.evaluate(() =>
			Object.values(globalThis.__vektoraTerminals()).join('\n'),
		);
	const panel = page.getByRole('region', { name: 'Git' });
	const message = panel.getByRole('textbox', { name: 'Commit message' });
	const agentTab = page.locator('[data-tab-id][data-active]');

	await check('an agent is started in the repository', async () => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill('Start ');
		await page
			.getByRole('option', { name: /^Start /u })
			.first()
			.waitFor();
		await page.keyboard.press('Enter');
		await page
			.getByRole('dialog', { name: /Search/u })
			.waitFor({ state: 'hidden' });
		await agentTab.locator('[data-figure]').waitFor();

		if (isReal) {
			// the tool draws its prompt, or asks whether the folder is trusted
			for (const from = Date.now(); Date.now() - from < 60_000;) {
				const text = await screen();

				if (/trust this/iu.test(text)) {
					stoppedAt = 'the tool asks whether to trust the folder';
					break;
				}
				if (/for shortcuts|Claude Code v/iu.test(text)) break;

				await sleep(500);
			}

			expect(!stoppedAt, stoppedAt);
			await sleep(1500);
			// one short turn: an agent that never worked has nothing to be asked of
			await page.locator('[data-pane] .xterm').last().click();
			await page.keyboard.type(
				'Look at git diff --staged --stat and answer in one short line what it is about. Change nothing.',
			);
			await page.keyboard.press('Enter');
		}

		// it is free once it ended a turn: only then can it be asked
		await agentTab.locator('[data-mood="idle"]').waitFor();
		await shot('commit-real-01-agent');

		return {};
	});

	if (!stoppedAt) {
		await check(
			'a message nobody asked for is not put in the box',
			async () => {
				await page.keyboard.press('Control+Shift+G');
				await panel
					.getByRole('region', { name: 'Staged' })
					.getByRole('button', { name: /^[A-Z]\s/u })
					.first()
					.waitFor();
				await sleep(1500);
				expect(
					(await message.inputValue()) === '',
					`the box holds: ${await message.inputValue()}`,
				);

				return {};
			},
		);

		await check(
			'the agent that is open is asked, and fills the box',
			async () => {
				const ask = panel.getByRole('button', {
					name: 'Write it with AI',
				});

				// the agent of the repository is the one that is asked, not a new
				// session: only an agent is waited for by its name
				await ask.click();
				await panel.getByText(/^Waiting for /u).waitFor();
				await shot('commit-real-02-asking');
				try {
					await page.waitForFunction(
						() =>
							document.querySelector(
								'textarea[aria-label="Commit message"]',
							)?.value !== '',
					);
				} catch (error) {
					// what the agent did instead, for whoever reads why it failed
					await shot('commit-real-03-not-handed');
					throw new Error(
						`${String(error).split('\n')[0]} — its terminal ends: ${(await screen()).replaceAll(/\s+/gu, ' ').slice(-700)}`,
					);
				}

				const written = await message.inputValue();
				const typed = await screen();

				await shot('commit-real-03-handed');
				expect(
					typed.replaceAll(/\s+/gu, '').includes('</commit-message>'),
					'the request was not typed in the terminal of the agent',
				);
				expect(
					STANDARD.test(written.split('\n')[0]),
					`not in the standard: ${written}`,
				);
				expect(
					(await panel.getByText(/^Waiting for /u).count()) === 0,
					'still waiting',
				);
				expect(
					(await panel.getByRole('status').count()) === 0,
					`the message lacks something: ${written}`,
				);
				if (!isReal)
					expect(
						written === `${HANDED}\n\n${BODY}`,
						`the message is: ${written}`,
					);

				// asking for a message commits nothing, and stages nothing
				expect(head() === before.head, 'a commit was made');
				expect(
					git('diff', '--staged', '--name-only') === before.staged,
					'what was staged changed',
				);

				return { written };
			},
		);

		if (!isReal)
			await check(
				'the agent is asked to answer, and given nothing to run for it',
				async () => {
					const { args, cwd } = JSON.parse(
						readFileSync(join(calls, 'agent.json'), 'utf8'),
					);
					const asked = readFileSync(
						join(calls, 'asked.txt'),
						'utf8',
					);

					expect(
						!args.includes('--allowedTools') &&
							!args.includes('--permission-mode'),
						`it was started with ${args.join(' ')}`,
					);
					expect(
						cwd.toLowerCase() === harness.toLowerCase(),
						`it ran in ${cwd}, not in ${harness}`,
					);
					expect(
						asked.includes('Do not commit') &&
							asked.includes('feat ✨'),
						`it was asked: ${asked}`,
					);
					expect(
						readdirSync(calls).length === 2,
						'a session of its own was started too',
					);

					return {};
				},
			);
	}
} finally {
	await browser?.close().catch(() => undefined);

	// only the app this check started is ended, with what it started
	if (app.exitCode === null)
		try {
			if (isWindows)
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

const failed = results.filter(({ ok }) => !ok).length;

console.log(
	JSON.stringify({ failed, isReal, model, results, stoppedAt }, null, 2),
);
process.exit(failed ? 1 : 0);
