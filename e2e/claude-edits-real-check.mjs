#!/usr/bin/env node
/**
 * Checks, in the real app with the real Claude Code opened by hand, that an edit has its
 * card in the terminal beside its differences and is answered once from either, that what
 * Claude Code asks by itself has a card too, and that the bar follows the model and its
 * effort.
 *
 * Claude speaks to a server of this check that imitates its API and works with settings
 * of its own: no tokens are spent, and nothing of the person is read or written.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/claude-edits-real-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CDP_PORT (9396).
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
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
	corePath ? pathToFileURL(join(corePath, 'index.mjs')).href : 'playwright-core'
);
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9396);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'vektora-edits-'));
const work = join(root, 'work');
const config = join(root, 'config');
const claude = join(root, 'claude');

mkdirSync(work);
mkdirSync(config);
claudeHome(claude, work);
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({
		agents: { integration: { editor: true, enabled: true } },
		window: { railOffered: true },
	}),
);

let writes = 0;
const api = await serveClaude(({ result, text }) => {
	if (result) return { text: 'Finished.' };

	const name = /^write (?<name>\S+)/u.exec(text)?.groups?.name;

	if (!name) return { text: 'Hello there.' };
	writes += 1;

	return {
		tool: 'Write',
		input: { content: `one\ntwo ${writes}\n`, file_path: join(work, name) },
	};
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
const choice = page.locator('section[data-choice]:visible');
const differences = page.locator('[data-proposal]:visible');
const terminal = page.locator('[data-pane]:visible .xterm').first();
const bar = page.locator('[data-agent-bar]:visible').first();
const say = async (text) => {
	await terminal.click();
	await page.keyboard.type(text);
	await sleep(400);
	await page.keyboard.press('Enter');
};
const press = (where, name) =>
	where.getByRole('button', { exact: true, name }).click();
const eventually = async (test, message) => {
	for (let tries = 0; tries < 40; tries++) {
		if (await test()) return;
		await sleep(200);
	}
	throw new Error(typeof message === 'string' ? message : await message());
};
const has = (name) => existsSync(join(work, name));
/** Nothing waits, on the screen nor in the core, and Claude went on. */
const over = async () => {
	await card.waitFor({ state: 'detached' });
	await differences.waitFor({ state: 'detached' });
	await eventually(
		async () => (await invoke('link_asks')).length === 0,
		'something still waits',
	);
	await sleep(1200);
	expect((await choice.count()) === 0, 'it is asked again');
};
const asked = async (name) => {
	await say(`write ${name}`);
	await card.waitFor();
	await differences.waitFor();
	await sleep(600);
	expect((await card.count()) === 1, 'there is more than one card');
	expect((await choice.count()) === 0, 'it is asked twice');
};
const told = (text, message) =>
	eventually(
		async () => (await bar.innerText()).includes(text),
		async () => `${message}: ${await bar.innerText()}`,
	);

try {
	await invoke('claude_plugin_change', { install: true });
	await startTerminal(page);
	await sleep(1500);
	await terminal.click();
	await page.keyboard.type(`cd "${work}"; claude --permission-mode default`);
	await page.keyboard.press('Enter');
	await bar.waitFor();
	await sleep(5000);
	await shot('started');

	await check('allowed in its card, it is written once', async () => {
		await asked('one.txt');
		await shot('asked');
		await press(card, 'Allow');
		await over();
		await eventually(() => has('one.txt'), 'it was not written');
		expect(
			readFileSync(join(work, 'one.txt'), 'utf8') === 'one\ntwo 1\n',
			'it is not what was allowed',
		);
	});
	await check('rejected in its card, it is not', async () => {
		await asked('two.txt');
		await press(card, 'Reject');
		await page.keyboard.press('Enter');
		await over();
		expect(!has('two.txt'), 'it was written');
	});
	await check('its differences closed, the card stays', async () => {
		await asked('three.txt');
		await page
			.locator('[data-pane-frame^="proposal:"]')
			.getByRole('button', { name: /^Close/u })
			.first()
			.click();
		await differences.waitFor({ state: 'detached' });
		await sleep(500);
		expect((await card.count()) === 1, 'its card went too');
		await press(card, 'See the changes');
		await differences.waitFor();
		await sleep(600);
		await press(differences, 'Accept');
		await over();
		await eventually(() => has('three.txt'), 'it was not written');
	});
	await check('answered in the terminal, both go', async () => {
		await asked('four.txt');
		await press(card, 'Answer in the terminal');
		await sleep(400);
		await page.keyboard.press('1');
		await over();
		await eventually(() => has('four.txt'), 'it was not written');
	});
	await check('going to another model has a card', async () => {
		await say('/model haiku');
		await choice.waitFor();
		await sleep(600);
		await shot('switch-model');
		await choice.getByRole('button', { name: /^No/u }).click();
		await choice.waitFor({ state: 'detached' });
		await sleep(800);
		expect(
			!(await bar.innerText()).includes('Haiku'),
			'the bar went to a model that was refused',
		);
		await say('/model haiku');
		await choice.waitFor();
		await sleep(600);
		await choice.getByRole('button', { name: /^Yes/u }).click();
		await choice.waitFor({ state: 'detached' });
		await told('Haiku', 'the bar does not follow it');
	});
	await check('the bar tells the effort as it changes', async () => {
		await say('/model opus');
		await sleep(1500);
		if (await choice.count())
			await choice.getByRole('button', { name: /^Yes/u }).click();
		await told('Opus', 'the bar does not follow the model');
		await say('/effort medium');
		await told('Medium', 'the bar does not tell the effort');
		await shot('effort');

		return { bar: (await bar.innerText()).replaceAll('\n', ' · ') };
	});
	await check('what is always allowed is not asked again', async () => {
		await asked('five.txt');

		const always = card.getByRole('button', { name: /always|edits/iu });

		await shot('always');
		await always.first().click();
		await over();
		await eventually(() => has('five.txt'), 'it was not written');
		await say('write six.txt');
		await eventually(() => has('six.txt'), 'it was asked again');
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
