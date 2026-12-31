#!/usr/bin/env node
// @ts-check
/**
 * Checks, in the real app, that what Claude asks of itself is told in a notice, and that
 * its buttons type the key it says, once, and only with nothing written in the box. A
 * program of this check draws the questions as Claude does and writes down each key it is
 * given: Claude is not started, and nothing is answered to anybody.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/claude-survey-real-check.mjs [--shots <dir>]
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

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
const root = mkdtempSync(join(tmpdir(), 'vektora-survey-'));
const config = join(root, 'config');
const program = join(root, 'asks.cjs');
const log = join(root, 'keys.txt');

mkdirSync(config);
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({ window: { railOffered: true } }),
);
writeFileSync(
	program,
	`const { appendFileSync } = require('node:fs');
const rule = '─'.repeat(70);
const asks = [
	['● How is Claude doing this session? (optional)', '  1: Bad    2: Fine   3: Good   0: Dismiss'],
	['● Can Anthropic look at your session transcript to help us improve Claude Code?', "  1: Yes   2: No   3: Don't ask again"],
];
const options = ['No', 'Yes', "Don't ask again"];
let at = 0;
let on = 0;
let text = '';
const menu = () => process.stdout.write('\\x1b[2J\\x1b[H' + ['● Listo', '', rule, '  Can Anthropic look at your session transcript to help us improve Claude Code?', '', '  Learn more: https://code.claude.com/docs', '', ...options.map((one, place) => (place === on ? '  ❯ ' : '    ') + one), '', '  enter to confirm · esc to close'].join('\\r\\n'));
const draw = () => at === 2 ? menu() : process.stdout.write('\\x1b[2J\\x1b[H\\x1b]0;✳ Claude Code\\x07' + ['● Listo', '', ...(asks[at] ?? []), '', rule, ('❯ ' + text).trimEnd(), rule].join('\\r\\n'));
process.stdin.setRawMode(true);
process.stdin.on('data', (data) => {
	const key = String(data);
	if (at === 2) {
		if (key === '\\x1b[B') on = Math.min(on + 1, 2);
		else if (key === '\\x1b[A') on = Math.max(on - 1, 0);
		else if (key === '\\r') { appendFileSync(process.argv[2], '<' + options[on] + '>'); at += 1; }
		// it takes a while, as Claude does
		setTimeout(draw, 250);
		return;
	}
	if (key === 'w') text = 'hola';
	else if (key === 'c') text = '';
	else if (/^[0-9]$/.test(key)) { appendFileSync(process.argv[2], key); at += 1; }
	draw();
});
draw();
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

	const notice = page.locator('[data-kind="rating"], [data-kind="share"]');
	const keys = () => (existsSync(log) ? readFileSync(log, 'utf8') : '');
	const check = (name, ok, more = {}) =>
		results.push({ name, ok: Boolean(ok), ...(ok ? {} : more) });

	await startTerminal(page);
	await sleep(2000);
	await page.locator('[data-pane]:visible .xterm-screen').last().click();
	await page.keyboard.type(
		`node "${program.replaceAll('\\', '/')}" "${log.replaceAll('\\', '/')}"`,
	);
	await page.keyboard.press('Enter');
	await notice.waitFor();
	check(
		'how it is doing is asked in a notice, with nothing answered',
		keys() === '',
	);
	if (shots)
		await page.screenshot({ path: join(shots, 'survey-rating.png') });

	await page.keyboard.type('w');
	await sleep(900);
	check(
		'with something written, it cannot be answered there',
		await notice.getByRole('button').first().isDisabled(),
	);
	await page.keyboard.type('c');
	await sleep(900);
	await notice.getByRole('button').nth(2).click();
	await sleep(1200);
	check('a button types its key, once', keys() === '3', { keys: keys() });

	const labels = await notice.getByRole('button').allInnerTexts();

	check(
		'giving the session away is another notice, and saying yes is last',
		(await notice.getAttribute('data-kind')) === 'share' &&
			/^(?:Sí|Yes)/u.test(labels.at(-1) ?? ''),
		{ labels },
	);
	if (shots) await page.screenshot({ path: join(shots, 'survey-share.png') });
	await notice.getByRole('button').first().click();
	await sleep(1200);
	check('no is no', keys() === '32', { keys: keys() });
	check(
		'the menu that takes the place of the box is a notice too, with nothing answered',
		(await notice.getAttribute('data-kind')) === 'share' && keys() === '32',
		{ keys: keys() },
	);
	if (shots) await page.screenshot({ path: join(shots, 'survey-menu.png') });
	await notice.getByRole('button', { name: /again|preguntar/iu }).click();
	await sleep(2500);
	check(
		'the arrows go to the answer that was pressed, past the one that gives it away',
		keys() === "32<Don't ask again>",
		{ keys: keys() },
	);
	check('it goes when the question does', (await notice.count()) === 0);
	await page.keyboard.type('w');
	await sleep(300);
	check(
		'the keyboard never left the terminal',
		await page.evaluate(
			() => document.activeElement?.className.includes('xterm') ?? false,
		),
	);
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
