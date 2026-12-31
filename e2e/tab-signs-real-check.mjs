#!/usr/bin/env node
// @ts-check
/**
 * Checks, in the real app, the sign over the icon of a tab: that a terminal where Claude
 * was opened by hand says that it works, asks, is done and rests, by its title and its
 * screen alone, and that a plain one says how its long command ended. A program of this
 * check draws the screen of Claude: Claude is not started.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/tab-signs-real-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CDP_PORT (9399).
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
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9399);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const LAYOUTS = {
	Side: 'Show the tabs in a column',
	Top: 'Show the tabs at the top',
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
const root = mkdtempSync(join(tmpdir(), 'vektora-signs-'));
const config = join(root, 'config');
const program = join(root, 'claude.cjs');
const state = join(root, 'state.txt');

mkdirSync(config);
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({
		language: 'en',
		// its picture tells here that it is known
		window: { claudeTabIcon: true, railOffered: true },
	}),
);
writeFileSync(state, 'rest');
writeFileSync(
	program,
	`const { readFileSync } = require('node:fs');
const rule = '─'.repeat(60);
const box = [rule, '❯ ', rule];
let turn = 0;
let last = '';
setInterval(() => {
	const now = readFileSync(process.argv[2], 'utf8');
	const isStill = now === 'rest' || now === 'ask';
	if (now === last && isStill) return;
	last = now;
	turn += 1;
	if (now === 'leave') {
		process.stdout.write('\\x1b]0;shell\\x07');
		process.exit(0);
	}
	const title = (isStill ? '✳' : turn % 2 ? '⠂' : '⠐') + ' Fix the tests';
	const rows = now === 'ask' ? ['Which one is it?', ' ❯ 1. Yes', '   2. No'] : ['● ' + now + ' ' + turn, ...box];
	process.stdout.write('\\x1b]0;' + title + '\\x07\\x1b[2J\\x1b[H' + rows.join('\\r\\n'));
}, 300);
`,
);

const env = { ...process.env };

for (const name of Object.keys(env))
	if (/^VEKTORA_(?:PANE|KEY|PORT|LINK)|^CLAUDE_CODE_SSE_PORT$/u.test(name))
		delete env[name];

const app = spawn(process.env.VEKTORA_EXE ?? '', [], {
	stdio: 'ignore',
	env: {
		...env,
		// the theme of the app is written in the folder of Claude: not in the one of the person
		CLAUDE_CONFIG_DIR: join(config, 'claude'),
		VEKTORA_CONFIG_DIR: config,
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
	},
});
let browser;

try {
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

	const check = (name, ok, more = {}) =>
		results.push({ name, ok: Boolean(ok), ...(ok ? {} : more) });
	const tabs = page.locator('[data-tab-id]');
	const signOf = (at) => tabs.nth(at).locator('[data-sign][role="img"]');
	/** Waits for the sign of a tab; an empty name is none. */
	const says = async (at, sign, name) => {
		let seen = '';

		for (let tries = 0; tries < 40; tries++) {
			const one = signOf(at);

			seen = (await one.count())
				? ((await one.getAttribute('data-sign')) ?? '')
				: '';
			if (seen === sign) break;
			await sleep(200);
		}
		check(name, seen === sign, { seen });
	};
	const shot = async (name) => {
		if (shots)
			await page.screenshot({ path: join(shots, `signs-${name}.png`) });
	};
	const type = async (line) => {
		await page.locator('[data-pane]:visible .xterm-screen').last().click();
		await page.keyboard.type(line);
		await page.keyboard.press('Enter');
	};
	const tell = (now) => writeFileSync(state, now);

	await startTerminal(page);
	await sleep(2000);
	check('a terminal at rest has no sign', (await signOf(0).count()) === 0);
	await type(
		`node "${program.replaceAll('\\', '/')}" "${state.replaceAll('\\', '/')}"`,
	);
	// it is known by the title it starts with
	await tabs.nth(0).locator('[data-figure]').waitFor();
	await says(0, '', 'Claude opened by hand and at rest has none');
	tell('work');
	await says(0, 'working', 'it says that it works');
	await shot('working');
	tell('ask');
	await says(
		0,
		'question',
		'it says that it asks, also while it is looked at',
	);
	await shot('question');
	tell('work');
	await says(0, 'working', 'answered, it works again');

	// from another tab: what it did is news
	await page.keyboard.press('Control+Shift+T');
	await sleep(2000);
	await says(0, 'working', 'it goes on saying it from another tab');
	tell('rest');
	await says(0, 'done', 'it says that it is done');
	await shot('done');
	for (const layout of ['Top', 'Side']) {
		await page.keyboard.press('Control+Shift+P');
		await page
			.getByRole('combobox', { name: 'Search' })
			.fill(`>${LAYOUTS[layout]}`);
		await sleep(500);
		await page.keyboard.press('Enter');
		await sleep(500);
		await says(
			0,
			'done',
			`so with the tabs at the ${layout.toLowerCase()}`,
		);
		tell('work');
		await says(0, 'working', `and that it works (${layout.toLowerCase()})`);
		await shot(layout);
		tell('rest');
		await says(0, 'done', `and is done again (${layout.toLowerCase()})`);
	}
	await tabs.nth(0).getByRole('tab').click();
	await says(0, '', 'looked at, it has nothing more to say');
	tell('leave');
	await sleep(1500);
	await says(0, '', 'once Claude ends, the terminal is one like any other');
} catch (error) {
	results.push({ name: 'the check itself', ok: false, error: String(error) });
} finally {
	await browser?.close().catch(() => undefined);
	try {
		execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], {
			stdio: 'ignore',
		});
	} catch {
		// it had ended
	}
	await sleep(1500);
	rmSync(root, {
		force: true,
		maxRetries: 10,
		recursive: true,
		retryDelay: 400,
	});
}

console.log(JSON.stringify(results, null, 2));
process.exit(results.every(({ ok }) => ok) ? 0 : 1);
