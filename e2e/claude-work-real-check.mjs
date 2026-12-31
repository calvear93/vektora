#!/usr/bin/env node
/**
 * Checks, in the real app with the real Claude Code, what they do together besides the
 * cards: Claude shows its edits in the app before it makes them, is told the file the
 * person looks at, uses the tools of the app, and takes the messages written in the box
 * under its terminal. Then, that a Claude outside of the app finds none of it.
 *
 * Claude speaks to a server of this check that imitates its API and works with settings
 * of its own: no tokens are spent, and nothing of the person is read or written.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/claude-work-real-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CDP_PORT (9396).
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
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
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9396);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'vektora-work-'));
const work = join(root, 'AI.Harness.Demo');
const config = join(root, 'config');
const claude = join(root, 'claude');
const notes = join(work, 'notes.txt');

mkdirSync(join(work, '.claude'), { recursive: true });
mkdirSync(config);
writeFileSync(join(work, 'AGENTS.md'), '# Demo\n\nA harness to try.\n');
writeFileSync(join(work, 'code.js'), 'const first = 1;\nconst second = 2;\n');
writeFileSync(join(work, 'closed.js'), 'const hidden = "NOT FOR CLAUDE";\n');
writeFileSync(join(work, '.env'), 'KEY=of-nobody\n');
writeFileSync(
	join(work, '.claude', 'settings.json'),
	JSON.stringify({ permissions: { deny: ['Read(./closed.js)'] } }),
);
claudeHome(claude, work);
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({
		agents: {
			access: { [work.replaceAll('\\', '/')]: { mode: 'default' } },
			integration: {
				cards: true,
				drives: true,
				editor: true,
				enabled: true,
			},
		},
		harnessRoots: [{ path: root, pattern: 'AI.Harness.*' }],
		window: { railOffered: true },
	}),
);

const requests = [];
const TOOL = /^use (?<tool>\w+) (?<input>\{.*\})$/u;
const api = await serveClaude(({ request, result, text }) => {
	requests.push(request);

	const told = JSON.stringify(result?.content ?? '');
	const line = text.trim().split('\n').at(-1);

	// after a refusal, what the person says next comes in the same message
	if (line === 'edit') return { input: { file_path: notes }, tool: 'Read' };
	if (
		/BEFORE|AFTER|MINE/u.test(told) &&
		!/updated|modified|reject|doesn't want/iu.test(told)
	) {
		const [had] = /BEFORE|AFTER|MINE/u.exec(readFileSync(notes, 'utf8'));

		return {
			tool: 'Edit',
			input: { file_path: notes, new_string: 'AFTER', old_string: had },
		};
	}
	if (result && !TOOL.test(line)) return { text: 'Done' };
	if (line === 'slow')
		return {
			input: { command: 'sleep 4; echo slept', description: 'Wait' },
			tool: 'Bash',
		};

	if (line === 'make')
		return {
			input: { command: 'touch asked.txt', description: 'Make a file' },
			tool: 'Bash',
		};

	const { input, tool } = TOOL.exec(line)?.groups ?? {};

	if (tool)
		return {
			input: JSON.parse(input),
			tool: `mcp__plugin_vektora_vektora__${tool}`,
		};

	return { text: 'Hello' };
});
const env = { ...process.env, ...claudeEnv(api.url, claude) };

for (const name of Object.keys(env))
	if (/^VEKTORA_(?:PANE|KEY|PORT|LINK)|^CLAUDE_CODE_SSE_PORT$/u.test(name))
		delete env[name];

const app = spawn(process.env.VEKTORA_EXE, [], {
	stdio: 'ignore',
	env: {
		...env,
		VEKTORA_CONFIG_DIR: config,
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
	},
});
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};
let browser;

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

page.setDefaultTimeout(12_000);

const invoke = (command, args) =>
	page.evaluate(
		([name, given]) => globalThis.__TAURI_INTERNALS__.invoke(name, given),
		[command, args],
	);
const shot = async (name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};
const check = async (name, run) => {
	const from = Date.now();

	try {
		results.push({
			name,
			ok: true,
			...(await run()),
			ms: Date.now() - from,
		});
	} catch (error) {
		await shot(`failed-${results.length}`).catch(() => undefined);
		results.push({
			error: String(error).split('\n').slice(0, 4).join(' '),
			name,
			ok: false,
		});
	}
};
const eventually = async (test, message) => {
	for (let tries = 0; tries < 60; tries++) {
		if (await test()) return;
		await sleep(200);
	}
	throw new Error(typeof message === 'function' ? message() : message);
};
const card = page.locator('section[data-ask]:visible');
const edit = page.locator('[data-proposal]:visible');
const terminal = page.locator('[data-pane]:visible .xterm').first();
const say = async (text) => {
	await terminal.click();
	await page.keyboard.type(text);
	await sleep(400);
	await page.keyboard.press('Enter');
};
/** What Claude was told by the tool it used, once it is. */
const used = async (tool, input, during) => {
	const before = api.turns.length;

	await say(`use ${tool} ${JSON.stringify(input)}`);
	await during?.();
	await eventually(
		() => api.turns.slice(before).some(({ result }) => result),
		`${tool} gave nothing`,
	);
	await sleep(500);

	return JSON.stringify(
		api.turns.slice(before).find(({ result }) => result).result.content,
	);
};
const propose = async () => {
	await say('edit');
	await edit.locator('.cm-content').first().waitFor();
	await sleep(700);
	expect((await card.count()) === 0, 'the edit has a card too');
	expect((await invoke('link_asks')).length === 1, 'it is asked twice');
};
const press = (name) => edit.getByRole('button', { exact: true, name }).click();
const settled = async () => {
	await edit.waitFor({ state: 'detached' });
	await sleep(900);
};
const holds = (text) =>
	eventually(
		() => readFileSync(notes, 'utf8').includes(text),
		() => `the file has ${readFileSync(notes, 'utf8')}`,
	);
/** What the last message to Claude carries. */
const lastSaid = () => JSON.stringify(requests.at(-1).messages.slice(-2));
const locks = () =>
	existsSync(join(claude, 'ide'))
		? readdirSync(join(claude, 'ide')).filter((name) =>
				name.endsWith('.lock'),
			)
		: [];

const asEditor = async (who) => {
	await check(
		`${who}: an edit is accepted among its differences`,
		async () => {
			writeFileSync(notes, 'one\r\nBEFORE\r\nthree\r\n');
			await propose();
			await shot(`${who}-edit`);
			await press('Accept');
			await settled();
			await holds('AFTER');
			expect(
				readFileSync(notes, 'utf8') === 'one\r\nAFTER\r\nthree\r\n',
				JSON.stringify(readFileSync(notes, 'utf8')),
			);
		},
	);
	await check(`${who}: an edit is put right first`, async () => {
		writeFileSync(notes, 'one\nBEFORE\nthree\n');
		await propose();
		await edit.locator('.cm-content').last().getByText('AFTER').click();
		await page.keyboard.press('End');
		await page.keyboard.type(' and MINE');
		await press('Accept with my changes');
		await settled();
		await holds('AFTER and MINE');
	});
	await check(`${who}: an edit is rejected`, async () => {
		writeFileSync(notes, 'one\nBEFORE\nthree\n');
		await propose();
		await press('Reject');
		await settled();
		await sleep(800);
		await holds('BEFORE');
		// Claude waits to be told what to do instead
		await terminal.click();
		await page.keyboard.press('Escape');
		await sleep(400);
	});
	await check(
		`${who}: answered in the terminal, it goes from the app`,
		async () => {
			writeFileSync(notes, 'one\nBEFORE\nthree\n');
			await propose();
			await terminal.click();
			await sleep(300);
			await page.keyboard.press('Enter');
			await settled();
			await holds('AFTER');
		},
	);
};

try {
	await startTerminal(page);
	await check('the app installs its plugin in Claude', async () => {
		const state = await invoke('claude_plugin_change', { install: true });

		expect(state.isInstalled && state.isEnabled, JSON.stringify(state));
		expect(
			locks().length === 1,
			`there are ${locks().length} files for Claude`,
		);
	});
	await check('a Claude opened by hand connects', async () => {
		await terminal.click();
		await say(`cd '${work}'`);
		await sleep(800);
		await say('claude --permission-mode default');
		await eventually(
			async () => (await invoke('editor_connected')).length === 1,
			'Claude did not connect',
		);
		await sleep(2500);
	});
	await asEditor('hand');
	await page.keyboard.press('Control+Shift+W');
	await page
		.getByRole('alertdialog')
		.getByRole('button')
		.last()
		.click({ timeout: 3000 })
		.catch(() => undefined);
	await check('the file for Claude goes with its terminal', () =>
		eventually(
			() => locks().length === 0,
			() => `they stay: ${locks()}`,
		),
	);

	await check('an agent of the app connects too', async () => {
		await page.keyboard.press('Control+Shift+K');
		// opened while the question about closing leaves: the field takes it late
		await sleep(400);
		await page.keyboard.type('Start Demo');
		await page
			.locator('[role="option"]')
			.getByText('Demo')
			.first()
			.waitFor();
		await page.keyboard.press('Enter');
		await page.locator('[data-agent-bar]').waitFor();
		await eventually(
			async () => (await invoke('editor_connected')).length === 1,
			'the agent did not connect',
		);
		await sleep(2500);
	});
	await asEditor('agent');

	await check(
		'Claude shows a file, and refuses the ones it may not',
		async () => {
			const told = await used('open_file', { line: 2, path: 'code.js' });

			await page
				.locator('.cm-content:visible')
				.getByText('second')
				.waitFor();
			expect(!/"is_error":true|cannot/iu.test(told), told);
			for (const path of ['.env', '../config/config.json'])
				expect(
					/not|cannot|outside/iu.test(
						await used('open_file', { path }),
					),
					`${path} was shown`,
				);
			await shot('file');
		},
	);
	await check(
		'it is told what the person selects, until they stop it',
		async () => {
			await say('hello');
			await sleep(1500);
			expect(
				!/second = 2/u.test(lastSaid()),
				'one it opened was told as chosen',
			);

			await page
				.locator('.cm-content:visible')
				.getByText('second')
				.dblclick();
			await page
				.locator('[data-shared-document]')
				.getByText('code.js')
				.waitFor({ state: 'attached' });
			await sleep(600);
			await shot('shared');
			await say('hello again');
			await sleep(1500);
			expect(
				/code\.js/u.test(lastSaid()) && /second/u.test(lastSaid()),
				lastSaid(),
			);

			await page.locator('[data-shared-document]').click();
			await sleep(600);
			await say('and now');
			await sleep(1500);

			const last = JSON.stringify(requests.at(-1).messages.at(-1));

			expect(!/code\.js/u.test(last), last);
			await page.locator('[data-shared-document]').click();
		},
	);
	await check('a file Claude may not read is not told', async () => {
		await used('open_file', { path: 'closed.js' });
		await page
			.locator('.cm-content:visible')
			.getByText('hidden')
			.dblclick();
		await sleep(600);
		await page.keyboard.press('Control+a');
		await sleep(600);
		await say('what is there');
		await sleep(1500);
		expect(
			!/NOT FOR CLAUDE/u.test(JSON.stringify(requests.at(-1))),
			'it was told',
		);
	});
	await check(
		'a command is asked once, and runs in a terminal that is seen',
		async () => {
			const told = await used(
				'run_in_terminal',
				{ command: 'echo made > made.txt' },
				async () => {
					await card.waitFor();
					await sleep(500);
					await shot('run');
					expect(
						(await invoke('link_asks')).length === 1,
						'it is asked twice',
					);
					expect(
						!existsSync(join(work, 'made.txt')),
						'it ran before',
					);
					await card
						.getByRole('button', { exact: true, name: 'Allow' })
						.click();
				},
			);

			await eventually(
				() => existsSync(join(work, 'made.txt')),
				`it did not run: ${told}`,
			);
			expect((await card.count()) === 0, 'it is asked again');
		},
	);
	await check('what is open is told, with no contents', async () => {
		const told = await used('list_open', {});

		expect(/code\.js|closed\.js/u.test(told), told);
		expect(!/NOT FOR CLAUDE/u.test(told), 'with what it holds');
	});

	const box = page.locator('[data-composer] textarea');

	await check('a message of several lines reaches Claude whole', async () => {
		await terminal.click();
		await page.keyboard.press('Control+g');
		await box.waitFor();
		await box.fill('One line\nand @notes');
		await page.keyboard.press('Escape');
		if (!(await box.count())) await page.keyboard.press('Control+g');
		await box.fill('One line\nand another with "quotes" & \\slashes');
		await page.keyboard.press('Enter');
		await eventually(
			() =>
				requests.at(-1) &&
				lastSaid().includes(
					String.raw`One line\nand another with \"quotes\" & \\slashes`,
				),
			lastSaid,
		);
		await sleep(700);
	});
	await check('a command of Claude is run from the box', async () => {
		await box.fill('/model sonnet');
		await page.keyboard.press('Escape');
		if (!(await box.count())) await page.keyboard.press('Control+g');
		await box.press('Enter');
		await sleep(1200);
		await shot('command');
		expect(!lastSaid().includes('/model sonnet'), 'it was sent as words');
		// it may ask whether to change it now: what is written then waits
		await terminal.click();
		await page.keyboard.press('Escape');
		await sleep(600);
	});
	await check('while Claude works, a message waits its turn', async () => {
		if (!(await box.count())) {
			await terminal.click();
			await page.keyboard.press('Control+g');
		}
		await box.fill('slow');
		await box.press('Enter');
		await sleep(1500);
		await box.fill('then this');
		await box.press('Enter');
		await sleep(600);
		await shot('queued');
		expect(
			!JSON.stringify(requests.at(-1)).includes('then this'),
			'it did not wait',
		);
		await eventually(
			() =>
				requests.some(({ messages }) =>
					JSON.stringify(messages).includes('then this'),
				),
			'it was never sent',
		);
		await sleep(1500);
	});
	await check('while Claude asks, a message is not sent', async () => {
		await box.fill('make');
		await box.press('Enter');
		await card.waitFor();
		await sleep(600);
		await box.fill('not yet');
		await box.press('Enter');
		await sleep(700);
		expect(
			(await box.inputValue()) === 'not yet',
			'it answered what was asked',
		);
		expect((await invoke('link_asks')).length === 1, 'it was answered');
		expect(!existsSync(join(work, 'asked.txt')), 'it was allowed');
		await shot('asking');
		await card.getByRole('button', { exact: true, name: 'Allow' }).click();
		await card.waitFor({ state: 'detached' });
		await sleep(900);
		await box.press('Enter');
		await eventually(
			() =>
				requests.some(({ messages }) =>
					JSON.stringify(messages).includes('not yet'),
				),
			'it was not sent after',
		);
	});
	await check('a Claude outside of the app finds none of it', async () => {
		const before = requests.length;

		// apart from this process: the server of this check has to answer it
		await new Promise((done, fail) => {
			const outside = spawn('claude', ['-p', 'hello'], {
				cwd: work,
				env,
				shell: true,
				stdio: 'ignore',
			});

			outside.once('exit', done);
			outside.once('error', fail);
		});

		const mine = requests.slice(before);

		expect(mine.length > 0, 'it asked nothing');
		expect(
			!mine.some(({ tools }) =>
				tools?.some(({ name }) => name.includes('vektora__')),
			),
			'it has the tools of the app',
		);
	});
} finally {
	await browser.close().catch(() => undefined);
	api.close();
	try {
		execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], {
			stdio: 'ignore',
		});
	} catch {
		// it had ended
	}
	await sleep(800);
	rmSync(root, {
		force: true,
		maxRetries: 5,
		recursive: true,
		retryDelay: 300,
	});
}

console.log(JSON.stringify({ results }, null, 2));
process.exit(results.every(({ ok }) => ok) ? 0 : 1);
