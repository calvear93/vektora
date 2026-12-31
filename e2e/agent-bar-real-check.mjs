// @ts-check
/**
 * Checks, in the built app, the bar under the terminal of an agent: it shows what
 * the hooks of the tool tell of its session (model, reasoning, mode), what is chosen
 * in it is typed in the terminal of the agent as one line after the other, and a new
 * agent is started with the model and the reasoning kept for new agents.
 *
 * The app is started by this script with settings of its own and a tool made up for
 * the check, which runs the hooks it is given as Claude Code would and keeps what
 * it is typed. **Nothing spends tokens**: no real AI tool is run.
 *
 * With `--real` the agent is the real Claude Code, started in the folder
 * VEKTORA_REAL_HARNESS names (one the tool already trusts: whether to trust a folder is
 * for the person to answer, and the check stops there if it is asked). **It uses your
 * login and spends tokens, and `/model` and `/effort` change the defaults Claude Code
 * keeps for you**: run it by hand and put them back after. Its turns are two short
 * ones on the cheapest model at low effort.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/agent-bar-real-check.mjs [--real] [--shots <dir>]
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
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];
const isWindows = process.platform === 'win32';
const isReal = process.argv.includes('--real');

if (!exe) throw new Error('VEKTORA_EXE says which app is checked');
if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const configDir = mkdtempSync(join(tmpdir(), 'vektora-bar-'));
const harness = isReal
	? resolve(process.env.VEKTORA_REAL_HARNESS ?? '')
	: join(configDir, 'greeter');
const calls = join(configDir, 'calls');
const tool = join(configDir, 'fake-tool.mjs');
const command = join(configDir, isWindows ? 'fake-claude.cmd' : 'fake-claude');

if (isReal && !process.env.VEKTORA_REAL_HARNESS)
	throw new Error('VEKTORA_REAL_HARNESS says where the agent is started');
if (!isReal) mkdirSync(harness);
mkdirSync(calls);

// what stands for the AI tool: it keeps what it was started with and each line it is
// typed, and its hooks tell the session it runs: the model it was started with, or
// the one it was last told to change to
writeFileSync(
	tool,
	`import { execSync } from 'node:child_process';
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);

if (args.includes('--version')) {
	console.log('0.0.0 (made up)');
	process.exit(0);
}

const calls = ${JSON.stringify(calls)};
const settings = args.indexOf('--settings');
const hooks =
	settings === -1
		? {}
		: JSON.parse(readFileSync(args[settings + 1], 'utf8')).hooks;
const at = (name, otherwise) =>
	args.includes(name) ? args[args.indexOf(name) + 1] : otherwise;
const session = {
	effort: { level: at('--effort', 'medium') },
	model: 'claude-' + at('--model', 'sonnet') + '-5-6',
	permission_mode: 'plan',
};
const hook = (event) => {
	const run = hooks[event]?.[0]?.hooks[0].command;

	if (run)
		execSync(run, {
			input: JSON.stringify({ hook_event_name: event, ...session }),
		});
};
const started = readdirSync(calls).filter((name) => name.startsWith('agent')).length + 1;

writeFileSync(join(calls, 'agent-' + started + '.json'), JSON.stringify({ args }));
console.log('made-up agent: ready');
hook('Stop');

let typed = '';

process.stdin.on('data', (data) => {
	typed += String(data);

	if (!/[\\r\\n]/u.test(typed)) return;

	const line = typed.trim();

	typed = '';
	appendFileSync(join(calls, 'typed-' + started + '.txt'), line + '\\n');
	console.log('made-up agent: took ' + line);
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
		window: { railOffered: true, tabs: 'side' },
		agents: { alerts: { flash: false, notify: false, sound: false } },
		harnessRoots: [{ path: dirname(harness), pattern: basename(harness) }],
		providers: [
			isReal
				? {
						id: 'claude',
						interactiveArgs: [
							'--model',
							'haiku',
							'--effort',
							'low',
						],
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
const typedBy = (agent) => {
	try {
		return readFileSync(join(calls, `typed-${agent}.txt`), 'utf8')
			.split('\n')
			.filter(Boolean);
	} catch {
		return [];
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

	page.setDefaultTimeout(40_000);
	await startTerminal(page);

	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const bar = page.locator('[data-pane-frame]:visible [data-agent-bar]');
	const session = bar.getByRole('button', { name: /^Session:/u });
	const panel = page.getByRole('dialog', { name: 'Session' });
	const more = bar.getByRole('button', { name: 'More of this session' });
	const part = (name) => panel.getByRole('group', { exact: true, name });
	const valueOf = (name) => session.getAttribute(`data-${name}`);
	const choose = async (of, name) => {
		await session.click();
		await part(of).getByRole('button', { name }).first().click();
		await page.keyboard.press('Escape');
		await panel.waitFor({ state: 'hidden' });
	};
	const start = async () => {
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
	};

	const screen = () =>
		page.evaluate(() =>
			Object.values(globalThis.__vektoraTerminals()).join('\n'),
		);
	const shown = (label, value) =>
		page.waitForFunction(
			([name, wanted]) =>
				document.querySelector(
					'[data-agent-bar] button[aria-label^="Session:"]',
				)?.dataset[name] === wanted,
			[label, value],
		);
	/** Has the agent do one short turn, and waits for it to be ready again. */
	const turn = async () => {
		await page.locator('[data-pane] .xterm').last().click();
		await page.keyboard.type('Answer only: ok');
		await page.keyboard.press('Enter');
		await page.locator('[data-agent-bar]:not([data-free])').waitFor();
		await page.locator('[data-agent-bar][data-free]').waitFor();
	};

	if (isReal) {
		page.setDefaultTimeout(120_000);

		await check(
			'the bar shows what Claude Code tells of its session',
			async () => {
				await start();
				await bar.waitFor();

				for (const from = Date.now(); Date.now() - from < 60_000;) {
					const text = await screen();

					expect(
						!/trust this/iu.test(text),
						'the tool asks whether to trust the folder',
					);
					if (/for shortcuts|Claude Code v/iu.test(text)) break;

					await sleep(500);
				}

				await sleep(1500);
				// before its first turn nothing can be typed to it from the bar
				await session.click();
				expect(
					await part('Mode').getByRole('button').first().isDisabled(),
					'the mode can be changed too soon',
				);
				await page.keyboard.press('Escape');
				await turn();
				// the model is the one the tool says it answered with, whatever the
				// one it was started with: it is told here, not expected
				await shown('effort', 'low');
				await shot('agent-bar-real-01-session');

				return {
					model: await valueOf('model'),
					mode: await valueOf('mode'),
				};
			},
		);

		if (results.every(({ ok }) => ok)) {
			await check('what is chosen changes the session', async () => {
				await choose('Reasoning', /^Medium/u);
				// the cheapest one: nothing dearer is chosen by this check
				await choose('Model', /^Haiku/u);
				await sleep(3000);
				await shot('agent-bar-real-02-changed');

				const changed = (await screen()).replaceAll(/\s+/gu, ' ');

				expect(
					/haiku/iu.test(changed.slice(-1500)),
					`the tool did not take the model: ${changed.slice(-400)}`,
				);
				await turn();
				// the tool itself tells them with its next turn
				await shown('effort', 'medium');
				await shot('agent-bar-real-03-told');

				return { model: await valueOf('model') };
			});

			await check('the mode changes from the bar', async () => {
				const tail = async () =>
					(await screen()).replaceAll(/\s+/gu, ' ').slice(-300);
				const before = await tail();

				await choose('Mode', /^Plan/u);
				await sleep(1500);

				const after = await tail();

				await shot('agent-bar-real-04-mode');
				// nothing is asked of it in a mode this check did not choose
				expect(before !== after, 'the terminal shows the same mode');

				return { after: after.slice(-120), before: before.slice(-120) };
			});
		}
	} else {
		await check(
			'the bar shows what the tool tells of its session',
			async () => {
				await start();
				await page.locator('[data-agent-bar][data-free]').waitFor();
				await page.waitForFunction(
					() =>
						document.querySelector(
							'[data-agent-bar] button[aria-label^="Session:"]',
						)?.dataset.model === 'sonnet',
				);
				expect(
					(await valueOf('effort')) === 'medium',
					`effort: ${await valueOf('effort')}`,
				);
				await bar
					.getByRole('button', { name: /^Session: .*plan/iu })
					.waitFor();
				await shot('agent-bar-01-session');

				// started by the person, it is not told a model nor a mode by the app
				const { args } = JSON.parse(
					readFileSync(join(calls, 'agent-1.json'), 'utf8'),
				);

				expect(
					!args.includes('--model') &&
						!args.includes('--permission-mode'),
					`it was started with ${args.join(' ')}`,
				);

				return {};
			},
		);

		await check(
			'what is chosen is typed, one line after the other',
			async () => {
				await choose('Model', /^Opus/u);
				await choose('Reasoning', /^High/u);
				await more.click();
				await page
					.getByRole('menuitemcheckbox', { name: 'Fast mode' })
					.click();
				await page.keyboard.press('Escape');

				for (
					let tries = 0;
					typedBy(1).length < 3 && tries < 40;
					tries += 1
				)
					await sleep(250);

				const typed = typedBy(1);

				await shot('agent-bar-02-typed');
				expect(
					JSON.stringify(typed) ===
						JSON.stringify([
							'/model opus',
							'/effort high',
							'/fast on',
						]),
					`it was typed: ${JSON.stringify(typed)}`,
				);

				return { typed };
			},
		);

		await check(
			'a new agent starts with what was kept for them',
			async () => {
				await more.click();
				await page
					.getByRole('menuitem', { name: 'Model of new agents' })
					.click();
				await page.getByRole('menuitem', { name: /haiku/iu }).click();
				await more.click();
				await page
					.getByRole('menuitem', { name: 'Reasoning of new agents' })
					.click();
				await page.getByRole('menuitem', { name: /low/iu }).click();
				await sleep(500);

				const kept = JSON.parse(
					readFileSync(join(configDir, 'config.json'), 'utf8'),
				).agents.startWith;

				expect(
					kept?.claude?.model === 'haiku' &&
						kept.claude.effort === 'low',
					`kept: ${JSON.stringify(kept)}`,
				);

				// from the menu beside the new tab button, this time
				await page
					.getByRole('button', { name: 'Choose what to open' })
					.click();
				await page
					.getByRole('group', { name: 'Agents' })
					.getByRole('menuitem')
					.first()
					.click();

				for (let tries = 0; tries < 40; tries += 1) {
					if (readdirSync(calls).includes('agent-2.json')) break;

					await sleep(250);
				}

				const { args } = JSON.parse(
					readFileSync(join(calls, 'agent-2.json'), 'utf8'),
				);
				const at = (name) => args[args.indexOf(name) + 1];

				expect(
					at('--model') === 'haiku',
					`the model is ${at('--model')}`,
				);
				expect(
					at('--effort') === 'low',
					`the effort is ${at('--effort')}`,
				);
				expect(
					!args.includes('--permission-mode') &&
						!args.includes('--allowedTools'),
					`it was started with ${args.join(' ')}`,
				);
				// and its bar shows what it runs with
				await page.waitForFunction(() =>
					[
						...document.querySelectorAll(
							'[data-agent-bar] button[aria-label^="Session:"]',
						),
					].some((button) => button.dataset.model === 'haiku'),
				);
				await shot('agent-bar-03-new-agent');

				return { args: args.slice(2) };
			},
		);

		await check(
			'a terminal is saved as a profile with the folder it is in',
			async () => {
				const tabs = page.getByRole('tab');
				const same = (a, b) =>
					a.replaceAll('\\', '/').toLowerCase() ===
					b.replaceAll('\\', '/').toLowerCase();
				const form = page.getByRole('dialog', {
					name: 'Save the terminal as a profile',
				});
				const saveAs = async (tab) => {
					await tab.click({ button: 'right' });
					await page
						.getByRole('menuitem', { name: 'Save as a profile…' })
						.click();
					await form.waitFor();
				};

				await tabs.first().click();
				await page.locator('[data-pane-frame]:visible .xterm').click();
				await page.keyboard.type(`cd '${calls}'`);
				await page.keyboard.press('Enter');
				await sleep(2000);
				await saveAs(tabs.first());
				await shot('agent-bar-04-save-profile');

				const folder = await form
					.getByLabel('Starting folder')
					.inputValue();

				expect(
					same(folder, calls),
					`the folder in the form: ${folder}`,
				);
				await form.getByLabel('Name').fill('Saved here');
				await form
					.getByRole('button', { name: /^Tab color: / })
					.click();
				await form
					.getByRole('button', { exact: true, name: 'Green' })
					.click();
				await page.keyboard.press('Escape');
				await form.getByRole('button', { name: 'Save' }).click();
				await form.waitFor({ state: 'hidden' });
				await sleep(500);

				const kept = JSON.parse(
					readFileSync(join(configDir, 'config.json'), 'utf8'),
				).shells.find(({ id }) => id === 'saved-here');

				expect(
					kept && same(kept.cwd, calls) && kept.color === 'green',
					`kept: ${JSON.stringify(kept)}`,
				);

				// the terminal it opens is in that folder: saved again, it says so
				const before = await tabs.count();

				await page
					.getByRole('button', { name: 'Choose what to open' })
					.click();
				await page
					.getByRole('group', { name: 'Terminal' })
					.getByRole('menuitem', { name: 'Saved here' })
					.click();
				await page.waitForFunction(
					(count) =>
						document.querySelectorAll('[role="tab"]').length >
						count,
					before,
				);
				await sleep(2500);
				await saveAs(tabs.last());

				const opened = await form
					.getByLabel('Starting folder')
					.inputValue();

				await shot('agent-bar-05-opened-from-profile');
				await page.keyboard.press('Escape');
				expect(same(opened, calls), `it was opened in ${opened}`);

				return { folder: kept.cwd };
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

console.log(JSON.stringify({ failed, results }, null, 2));
process.exit(failed ? 1 : 0);
