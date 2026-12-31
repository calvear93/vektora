// @ts-check
/**
 * Checks, in the built app, that a flow runs real processes: the app is started by
 * this script with settings of its own, a flow in them and a tool made up for the
 * check. The tool stands for the AI tool: it runs the hooks it is given as Claude
 * Code would, and tells how its step went with the command a real agent is told to
 * run (`vektora-cli flow done`), found on the `PATH` the app gives it.
 *
 * The flow: a developer, then a tester (in a tab, checked by a command, which fails
 * once and sends the flow back with why) beside a security review with no terminal,
 * then a step that ends its turn without a word, and a command that ends the flow.
 *
 * Nothing here spends tokens: no real AI tool is run.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> node e2e/flows-real-check.mjs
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
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9341);

if (!exe) throw new Error('VEKTORA_EXE says which app is checked');

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const configDir = mkdtempSync(join(tmpdir(), 'vektora-flows-'));
const repo = join(configDir, 'repo');
const calls = join(configDir, 'calls');
const tool = join(configDir, 'fake-tool.mjs');
const isWindows = process.platform === 'win32';
const command = join(configDir, isWindows ? 'fake-claude.cmd' : 'fake-claude');
const passes = `"${process.execPath}" -e "process.exit(0)"`;

mkdirSync(repo);
mkdirSync(calls);

// what stands for the AI tool: it keeps what it was started with, runs the hooks of
// the settings it is given, and gives the verdict its role says
writeFileSync(
	tool,
	`import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);

if (args.includes('--version')) {
	console.log('0.0.0 (made up)');
	process.exit(0);
}

const calls = ${JSON.stringify(calls)};
const said = args.join(' ');
const role = /ROLE:(?<role>\\w+)/u.exec(said)?.groups.role ?? 'none';
const settings = args.indexOf('--settings');
const hooks =
	settings === -1
		? {}
		: JSON.parse(readFileSync(args[settings + 1], 'utf8')).hooks;
const hook = (event) => {
	const run = hooks[event]?.[0]?.hooks[0].command;

	if (run)
		execSync(run, { input: JSON.stringify({ hook_event_name: event }) });
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
// the command a real agent is told to run, found on the PATH of its terminal
const verdict = (words) => execSync('vektora-cli flow done ' + words, { stdio: 'pipe' });
const times = readdirSync(calls).filter((name) => name.startsWith(role)).length;

writeFileSync(
	join(calls, role + '-' + (times + 1) + '.json'),
	JSON.stringify({ args, cwd: process.cwd(), flowFile: process.env.VEKTORA_FLOW_FILE ?? '' }),
);
console.log('made-up agent ' + role + ': working');
hook('UserPromptSubmit');
await wait(1200);

if (role === 'tester' && times === 0) verdict('--fail "two tests fail"');
else if (role === 'silent') console.log('made-up agent: nothing to say');
else verdict('--ok --summary "' + role + ' did its part"');

hook('Stop');

// a session with a terminal waits for the person; a run with none ends
if (!args.includes('-p')) setInterval(() => undefined, 1000);
`,
);
writeFileSync(
	command,
	isWindows
		? `@"${process.execPath}" "${tool}" %*\r\n`
		: `#!/bin/sh\nexec "${process.execPath}" "${tool}" "$@"\n`,
	{ mode: 0o755 },
);

const step = (id, more) => ({
	id,
	kind: 'agent',
	name: id,
	prompt: `ROLE:${id} {goal} {reason}`,
	...more,
});

writeFileSync(
	join(configDir, 'config.json'),
	JSON.stringify({
		flows: [
			{
				id: 'checked',
				name: 'Checked flow',
				finish: 'command',
				finishCommand: passes,
				folder: repo,
				model: 'sonnet',
				stages: [
					{
						steps: [
							step('developer', {
								effort: 'low',
								instructions: 'Never push.',
								model: 'haiku',
								permissionMode: 'acceptEdits',
							}),
						],
					},
					{
						join: 'all',
						steps: [
							step('tester', {
								allowedTools: ['Read'],
								backTo: 'developer',
								check: passes,
								done: 'command',
								onFail: 'back',
							}),
							step('security', { runIn: 'headless' }),
						],
					},
					{ steps: [step('silent', {})] },
				],
			},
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
			error: String(error).split('\n').slice(0, 3).join(' '),
			name,
			ok: false,
		});
	}
};
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};
const call = (name) =>
	JSON.parse(readFileSync(join(calls, `${name}.json`), 'utf8'));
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

	const flow = page.locator('[data-flow]');
	const waitStatus = (name, wanted) =>
		page.waitForFunction(
			([label, value]) =>
				[...document.querySelectorAll('[data-flow-step]')]
					.find((node) => node.getAttribute('aria-label') === label)
					?.getAttribute('data-status') === value,
			[name, wanted],
		);

	/** How the flow is, for the error of a check that waited in vain. */
	const state = () =>
		page.evaluate(() =>
			[
				...[...document.querySelectorAll('[data-flow-step]')].map(
					(node) =>
						`${node.getAttribute('aria-label')}=${node.getAttribute('data-status')} (${node.textContent?.slice(0, 160)})`,
				),
				...[
					...document.querySelectorAll('[data-flow] [role="status"]'),
				].map((note) => note.textContent),
			].join(' | '),
		);
	const orTell = async (waiting) => {
		try {
			await waiting;
		} catch (error) {
			throw new Error(
				`${String(error).split('\n')[0]} — ${await state()}`,
			);
		}
	};

	await check(
		'a flow of the settings opens, and starts its first agent',
		async () => {
			await page
				.getByRole('button', { exact: true, name: 'Flows' })
				.click();
			await page.locator('[data-flow-entry="checked"]').click();
			await page
				.getByRole('dialog', { name: 'Flows' })
				.getByRole('button', { exact: true, name: 'Open and edit' })
				.click();
			await flow.waitFor();
			await flow.getByLabel('Goal').fill('a login');
			await flow
				.getByRole('button', { exact: true, name: 'Start' })
				.click();
			await waitStatus('developer', 'running');
			// the terminal of the agent is under the graph, with what it printed
			await flow
				.locator('.xterm')
				.getByText('made-up agent developer: working')
				.waitFor();
			await waitStatus('developer', 'ok');

			const { args, cwd, flowFile } = call('developer-1');
			const at = (name) => args[args.indexOf(name) + 1];

			expect(at('--model') === 'haiku', `the model is ${at('--model')}`);
			expect(at('--effort') === 'low', `the effort is ${at('--effort')}`);
			expect(
				at('--permission-mode') === 'acceptEdits',
				`the mode is ${at('--permission-mode')}`,
			);
			expect(
				at('--append-system-prompt').startsWith('Never push.') &&
					at('--append-system-prompt').includes(
						'vektora-cli flow done',
					),
				`the instructions are ${at('--append-system-prompt')}`,
			);
			// the one command of the shell it runs unasked is its verdict, and it comes
			// last: the tool takes every word after it
			expect(
				args.at(-2) === '--allowedTools' &&
					args.at(-1) === 'Bash(vektora-cli flow done:*)',
				`the last arguments are ${args.slice(-2).join(' ')}`,
			);
			expect(
				args.some((arg) => arg.startsWith('ROLE:developer a login')),
				'its prompt does not say the goal',
			);
			// with no harness, it works in the folder of the flow
			expect(
				cwd.toLowerCase() === repo.toLowerCase(),
				`it ran in ${cwd}, not in ${repo}`,
			);
			expect(
				flowFile.endsWith('.flow'),
				`its verdict goes to ${flowFile}`,
			);

			return { args: args.filter((arg) => arg.startsWith('--')) };
		},
	);

	await check(
		'a step in a tab and one with no terminal run at the same time; a failure goes back with why',
		async () => {
			// the tester fails first: the developer runs again, told why
			await flow.getByText('Round 2 of').waitFor();
			await waitStatus('developer', 'running');
			await waitStatus('developer', 'ok');

			const again = call('developer-2');

			expect(
				again.args.some((arg) => arg.includes('two tests fail')),
				`the developer was not told why: ${again.args.join(' | ')}`,
			);

			const security = call('security-1');

			// the step with no terminal took the model of the flow
			expect(
				security.args[security.args.indexOf('--model') + 1] ===
					'sonnet',
				`security ran with ${security.args.join(' ')}`,
			);
			expect(security.args.includes('-p'), 'security ran in a terminal');

			const tester = call('tester-1');

			expect(
				tester.args.at(-1) === 'Read,Bash(vektora-cli flow done:*)',
				`the tools of the tester are ${tester.args.at(-1)}`,
			);
		},
	);

	await check(
		'a command says when a step is done, and a silent agent has its step ask',
		async () => {
			await orTell(waitStatus('tester', 'ok'));
			await orTell(waitStatus('security', 'ok'));
			await orTell(waitStatus('silent', 'asking'));

			const alert = flow
				.getByRole('article', { exact: true, name: 'silent' })
				.getByRole('alert');

			await alert
				.getByText('It ended its turn without saying how it went.')
				.waitFor();
			await alert.getByRole('button', { name: 'Mark as done' }).click();
		},
	);

	await check(
		'the command of the flow ends it, and its agents ran twice at most',
		async () => {
			await flow.getByText('Done', { exact: true }).first().waitFor();
			await flow
				.getByRole('button', { exact: true, name: 'Start again' })
				.waitFor();

			const ran = readdirSync(calls).sort();

			expect(
				JSON.stringify(ran) ===
					JSON.stringify([
						'developer-1.json',
						'developer-2.json',
						'security-1.json',
						'security-2.json',
						'silent-1.json',
						'tester-1.json',
						'tester-2.json',
					]),
				`the agents that ran: ${ran.join(', ')}`,
			);

			return { ran };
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
