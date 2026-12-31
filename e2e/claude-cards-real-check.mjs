#!/usr/bin/env node
/**
 * Checks, in the real app with the real Claude Code, that what Claude asks is answered
 * from the cards of the app: for an agent the app starts, and for a Claude opened by hand
 * once the plugin is installed. A permission is allowed, refused and answered in the
 * terminal; a question and a plan are answered; and with Claude gone nothing waits.
 *
 * Claude speaks to a server of this check that imitates its API and works with settings
 * of its own: no tokens are spent, and nothing of the person is read or written.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/claude-cards-real-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CDP_PORT (9395).
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { claudeEnv, claudeHome, serveClaude } from './claude-api.lib.mjs';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath ? pathToFileURL(join(corePath, 'index.mjs')).href : 'playwright-core'
);
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9395);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'vektora-cards-'));
const work = join(root, 'AI.Harness.Demo');
const config = join(root, 'config');
const claude = join(root, 'claude');

mkdirSync(work, { recursive: true });
mkdirSync(config);
writeFileSync(join(work, 'AGENTS.md'), '# Demo\n\nA harness to try.\n');
claudeHome(claude, work);
// a harness with settings of its own, which say nothing of the plugin of Vektora
mkdirSync(join(work, '.claude'), { recursive: true });
writeFileSync(
	join(work, '.claude', 'settings.json'),
	JSON.stringify({
		enabledPlugins: { 'another@nowhere': true },
		skillOverrides: { 'another-skill': 'off' },
	}),
);
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({
		agents: {
			access: { [work.replaceAll('\\', '/')]: { mode: 'default' } },
			integration: { enabled: true },
		},
		harnessRoots: [{ path: root, pattern: 'AI.Harness.*' }],
		window: { railOffered: true },
	}),
);

const QUESTION = 'Which colour?';
/** A mail that is wrapped on the screen, a code and a table, as Claude gives them. */
const DRAFT = [
	'Here it is:',
	'',
	'> **Subject:** The window moves',
	'>',
	`> Hi Ana, ${'the window of the change moves to Thursday at nine '.repeat(5)}so nobody has to stay late.`,
	'>',
	'> - it takes *one* hour',
	'> - see [the plan](https://example.com/plan)',
	'',
	'```sh',
	'npm run check-everything',
	'```',
	'',
	'| Name | Hour |',
	'|------|------|',
	'| Window | Nine |',
].join('\n');
const api = await serveClaude(({ result, text }) => {
	const told = JSON.stringify(result?.content ?? '');
	const plan = /no file at (?<path>.*?\.md)/u.exec(told)?.groups?.path;

	if (plan)
		return {
			tool: 'Write',
			input: { content: '# The plan\n\n1. One\n2. Two\n', file_path: JSON.parse(`"${plan}"`) },
		};
	if (/plans/u.test(told) && /created|written|updated/u.test(told))
		return { input: {}, tool: 'ExitPlanMode' };
	if (result) return { text: `Finished: ${told.slice(0, 200)}` };
	if (/^make /u.test(text))
		return {
			tool: 'Bash',
			input: { command: `touch ${text.slice(5).trim()}`, description: 'Make a file' },
		};
	if (/^repo/u.test(text))
		return {
			tool: 'Bash',
			input: { command: 'git --version && sleep 4', description: 'With Git' },
		};
	if (/^ask/u.test(text))
		return {
			tool: 'AskUserQuestion',
			input: {
				questions: [
					{
						header: 'Colour',
						multiSelect: false,
						question: QUESTION,
						options: [
							{ description: 'warm', label: 'Red' },
							{ description: 'cold', label: 'Blue' },
						],
					},
					...(/two/u.test(text)
						? [
								{
									header: 'Size',
									multiSelect: false,
									question: 'Which size?',
									options: [
										{ description: 'a', label: 'Small' },
										{ description: 'b', label: 'Large' },
									],
								},
							]
						: []),
				],
			},
		};
	if (/^plan/u.test(text))
		return { input: { plan: '# The plan' }, tool: 'ExitPlanMode' };

	if (/^draft/u.test(text)) return { text: DRAFT };

	return { text: 'Hello' };
});
const app = spawn(process.env.VEKTORA_EXE, [], {
	stdio: 'ignore',
	env: {
		...process.env,
		...claudeEnv(api.url, claude),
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

page.setDefaultTimeout(15_000);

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
		results.push({ name, ok: true, ...(await run()), ms: Date.now() - from });
	} catch (error) {
		await shot(`failed-${results.length}`).catch(() => undefined);
		results.push({ error: String(error).split('\n').slice(0, 4).join(' '), name, ok: false });
	}
};
const card = page.locator('section[data-ask]:visible');
const say = async (text) => {
	await page.keyboard.type(text);
	await sleep(400);
	await page.keyboard.press('Enter');
};
const asked = async (text) => {
	const from = Date.now();

	await say(text);
	await card.waitFor();
	const took = Date.now() - from;

	await sleep(500);

	return took;
};
/** What the terminal on show says. */
const shown = () =>
	page.evaluate(() =>
		[...document.querySelectorAll('.xterm-rows')]
			.filter((one) => one.getBoundingClientRect().width > 0)
			.map((one) => one.textContent.replaceAll('\u00A0', ' '))
			.join('\n'),
	);
const press = (name) => card.getByRole('button', { exact: true, name }).click();
const gone = () => card.waitFor({ state: 'detached' });
const eventually = async (test, message) => {
	for (let tries = 0; tries < 50; tries++) {
		if (await test()) return;
		await sleep(200);
	}
	throw new Error(message);
};
// it asks for other things in between: what counts is the last answer to a tool
const lastTurn = () =>
	JSON.stringify(api.turns.findLast(({ result }) => result)?.result.content ?? '');

/** What is asked, whoever started that Claude. */
const answers = async (who) => {
	await check(`${who}: a permission is allowed from the card`, async () => {
		const ms = await asked(`make ${who}-one.txt`);

		await shot(`${who}-permission`);
		await press('Allow');
		await gone();
		await eventually(
			() => existsSync(join(work, `${who}-one.txt`)),
			'the command did not run',
		);
		await sleep(700);

		return { card: ms };
	});
	await check(`${who}: its avatar tells it is with Git`, async () => {
		await page.locator('[data-pane]:visible .xterm').first().click();
		await asked('repo now');
		await press('Allow');
		await gone();
		await page.locator('[data-gesture="git"]').first().waitFor();
		await shot(`${who}-avatar-git`);
		await eventually(
			async () => (await page.locator('[data-gesture="git"]').count()) === 0,
			'it is still with Git',
		);
		await sleep(700);
	});
	await check(`${who}: a refusal reaches Claude with its reason`, async () => {
		await page.locator('[data-pane]:visible .xterm').first().click();
		await asked(`make ${who}-two.txt`);
		await press('Reject');
		await page.keyboard.type('Use another name');
		await page.keyboard.press('Enter');
		await gone();
		await eventually(
			() => lastTurn().includes('Use another name'),
			`Claude was told ${lastTurn()}`,
		);
		expect(!existsSync(join(work, `${who}-two.txt`)), 'it ran');
		await sleep(700);
	});
	const pill = page.locator('button[data-ask]:visible');
	const waits = async () => (await invoke('link_asks')).length;

	await check(`${who}: answered in the terminal, the card goes`, async () => {
		await page.locator('[data-pane]:visible .xterm').first().click();
		await asked(`make ${who}-three.txt`);
		await press('Answer in the terminal');
		await gone();
		await sleep(300);
		expect(!existsSync(join(work, `${who}-three.txt`)), 'leaving it decided');
		await page.keyboard.press('Enter');
		await eventually(
			() => existsSync(join(work, `${who}-three.txt`)),
			'the terminal did not take the answer',
		);
		// Claude does not tell the card it was answered elsewhere
		await eventually(async () => (await waits()) === 0, 'it still waits');
		await pill.waitFor({ state: 'detached' });
		await sleep(700);
	});
	await check(`${who}: refused in the terminal, nothing is left`, async () => {
		await page.locator('[data-pane]:visible .xterm').first().click();
		await asked(`make ${who}-refused.txt`);
		await press('Answer in the terminal');
		await pill.waitFor();
		await page.keyboard.press('Escape');
		await eventually(async () => (await waits()) === 0, 'it still waits');
		await pill.waitFor({ state: 'detached' });
		expect(!existsSync(join(work, `${who}-refused.txt`)), 'it ran');
		await sleep(700);
		// the refusal goes with what is said next, and it is what gets the answer
		await say('hello');
		await sleep(2500);
	});
	await check(`${who}: begun in the terminal, taken up in the card`, async () => {
		await page.locator('[data-pane]:visible .xterm').first().click();
		await asked('ask two');
		// folded, the keys are for the terminal: a number answers the first one there
		await press('Answer in the terminal');
		await pill.waitFor();
		await page.locator('[data-pane]:visible .xterm-screen').first().click();
		await page.keyboard.press('1');
		await pill.waitFor();
		await sleep(2500);
		await shot(`${who}-pill`);
		expect((await waits()) === 1, 'the card cannot be come back to');
		await pill.click();
		await card.getByText('Blue').click();
		await press('Next');
		await card.getByText('Large').click();
		await press('Next');
		await sleep(500);
		await press('Answer');
		await gone();
		await eventually(
			() => /Blue/u.test(lastTurn()) && /Large/u.test(lastTurn()),
			`Claude was told ${lastTurn()}`,
		);
		await sleep(700);
	});
	await check(`${who}: a question is answered from the card`, async () => {
		await page.locator('[data-pane]:visible .xterm').first().click();
		await asked('ask me');
		await card.getByText('Blue').click();
		await press('Answer');
		await gone();
		await eventually(() => lastTurn().includes('Blue'), `Claude was told ${lastTurn()}`);
		await sleep(700);
	});
	await check(`${who}: what it wrote is copied as it wrote it`, async () => {
		const corner = page.locator('[data-draft-corner]:visible');
		const screen = page.locator('[data-pane]:visible .xterm-screen').first();

		await page.locator('[data-pane]:visible .xterm').first().click();
		await say('draft a mail');
		await page
			.locator('[data-agent-bar]:visible')
			.getByRole('button', { name: '1 draft ready' })
			.waitFor();
		await sleep(1000);
		// what is copied is kept here: the clipboard of the person is not touched
		await page.evaluate(() => {
			globalThis.copied = [];
			navigator.clipboard.write = async ([item]) => {
				const read = async (type) => (await item.getType(type)).text();

				globalThis.copied.push({
					html: await read('text/html'),
					text: await read('text/plain'),
				});
			};
		});

		const box = await screen.boundingBox();
		const found = {};

		for (let y = box.y + box.height - 8; y > box.y; y -= 14) {
			await page.mouse.move(box.x + 60, y);
			await sleep(190);
			if ((await corner.count()) === 0) continue;

			const kind = await corner.getAttribute('data-draft-corner');

			if (found[kind]) continue;
			await shot(`${who}-draft-${kind}`);
			await corner.getByRole('button').first().click();
			await sleep(300);
			found[kind] = await page.evaluate(() => globalThis.copied.at(-1));
		}

		expect(
			found.quote && found.code && found.table,
			`it has buttons on ${Object.keys(found)}`,
		);
		expect(
			found.quote.html.includes('<strong>Subject:</strong>') &&
				found.quote.html.includes('href="https://example.com/plan"') &&
				/late\.\n\n- it takes one hour\n- see/u.test(found.quote.text),
			JSON.stringify(found.quote),
		);
		expect(found.code.text === 'npm run check-everything', found.code.text);
		expect(/Window\tNine/u.test(found.table.text), found.table.text);
	});
	await check(`${who}: a plan is approved from the card`, async () => {
		await page.locator('[data-pane]:visible .xterm').first().click();
		await page.keyboard.press('Shift+Tab');
		await sleep(400);
		await page.keyboard.press('Shift+Tab');
		await sleep(400);
		await asked('plan it');
		await card.getByRole('heading', { name: 'The plan' }).waitFor();
		await shot(`${who}-plan`);
		await press('Approve');
		await gone();
		await eventually(
			() => /approved/iu.test(lastTurn()),
			`Claude was told ${lastTurn()}`,
		);
		await sleep(700);
	});
	const planAgain = async () => {
		// approved, it left its mode: it is taken back to it
		for (const _ of [1, 2, 3, 4]) {
			if (/plan mode on/u.test(await shown())) break;
			await page.locator('[data-pane]:visible .xterm').first().click();
			await page.keyboard.press('Shift+Tab');
			await sleep(500);
		}
		await asked('plan it');
		await card.getByRole('heading', { name: 'The plan' }).waitFor();
	};
	await check(`${who}: a plan is sent back with what to change`, async () => {
		await planAgain();
		await card.getByRole('textbox').last().fill('use only one step');
		await press('Ask for changes');
		await gone();
		await eventually(
			() => /use only one step/u.test(lastTurn()),
			`Claude was told ${lastTurn()}`,
		);
		await sleep(700);
		await shot(`${who}-plan-back`);
	});
	await check(`${who}: a plan is approved with comments`, async () => {
		await planAgain();
		await card.getByRole('textbox').last().fill('name it lima');
		await press('Approve with comments');
		await gone();
		await eventually(
			() =>
				/approved/iu.test(lastTurn()) && /name it lima/u.test(lastTurn()),
			`Claude was told ${lastTurn()}`,
		);
		await sleep(700);
		await shot(`${who}-plan-noted`);
		expect(
			/Approved Claude's plan/u.test(await shown()),
			'it is not shown as approved',
		);
	});
	await check(`${who}: with Claude gone nothing waits`, async () => {
		await page.locator('[data-pane]:visible .xterm').first().click();
		await asked(`make ${who}-four.txt`);
		expect((await invoke('link_asks')).length === 1, 'more than one waits');
		await page.keyboard.press('Control+Shift+W');

		const sure = page.getByRole('alertdialog').getByRole('button').last();

		// closing something that works asks first
		await sure.waitFor({ timeout: 3000 }).then(
			() => sure.click(),
			() => undefined,
		);
		await eventually(
			async () => (await invoke('link_asks')).length === 0,
			'it still waits',
		);
		expect(!existsSync(join(work, `${who}-four.txt`)), 'closing it allowed it');
	});
};

try {
	await startTerminal(page);
	await check('the app installs its plugin in Claude', async () => {
		const state = await invoke('claude_plugin_change', { install: true });

		expect(state.isInstalled && state.isEnabled, JSON.stringify(state));
	});
	await page.locator('[data-pane] .xterm').first().click();
	await say(`cd '${work}'`);
	await sleep(800);
	await say('claude --permission-mode default');
	await sleep(7000);
	await answers('hand');

	// the ones the app starts take the plugin with them
	await page.getByRole('button', { name: /^Start Demo|^Run Demo/u }).first().click().catch(async () => {
		await page.keyboard.press('Control+Shift+A');
		await page.getByText('Demo', { exact: true }).first().hover();
		await page.getByRole('button', { name: /Demo/u }).last().click();
	});
	await sleep(8000);
	await shot('agent-started');
	await answers('agent');
	await check('the app takes its plugin away', async () => {
		const state = await invoke('claude_plugin_change', { install: false });

		expect(!state.isInstalled, JSON.stringify(state));
	});
} finally {
	await browser.close().catch(() => undefined);
	api.close();
	try {
		execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], { stdio: 'ignore' });
	} catch {
		// it had ended
	}
	await sleep(800);
	rmSync(root, { force: true, maxRetries: 5, recursive: true, retryDelay: 300 });
}

console.log(JSON.stringify({ results }, null, 2));
process.exit(results.every(({ ok }) => ok) ? 0 : 1);
