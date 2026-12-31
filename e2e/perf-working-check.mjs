#!/usr/bin/env node
// @ts-check
/**
 * Measures what the built app costs while agents work: the processor taken by what draws
 * its page and by the process of the GPU, each apart, with several terminals where a
 * program of this check draws the screen of Claude at work. Claude is not started, and
 * nothing spends tokens.
 *
 * It takes about a minute. The figures are of this computer, and of one processor: they
 * are for comparing two builds on it, one after the other.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/perf-working-check.mjs [--plain] [--causes] [--rest 8000] [--shots <dir>]
 *
 * `--plain` measures a window with no material. `--causes` measures it again with each
 * thing that moves taken away. Env: VEKTORA_CDP_PORT (9363).
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9363);
const valueOf = (name) => {
	const at = process.argv.indexOf(name);

	return at === -1 ? undefined : process.argv[at + 1];
};
const isPlain = process.argv.includes('--plain');
const REST = Number(valueOf('--rest') ?? 8000);
const shots = valueOf('--shots');
/** How many terminals work at once. */
const TERMINALS = 4;

if (!exe) throw new Error('VEKTORA_EXE says which app is measured');
if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const root = mkdtempSync(join(tmpdir(), 'vektora-work-'));
const config = join(root, 'config');
const program = join(root, 'claude.cjs');

mkdirSync(config);
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({
		language: 'en',
		terminal: { fontLigatures: true, fontSize: 16, renderer: 'webgl' },
		window: {
			backdrop: isPlain ? 'none' : 'mica',
			backdropContent: !isPlain,
			claudeTabIcon: true,
			railOffered: true,
		},
	}),
);
// as Claude does: its line of work changes ten times a second, and its answer grows
writeFileSync(
	program,
	`const out = (text) => process.stdout.write(text);
const grey = (text) => '\\x1b[2m' + text + '\\x1b[22m';
const words = 'the terminal draws what it is told and nothing else than that';
let turn = 0;
out('\\x1b]0;✳ Fix the tests\\x07\\x1b[2J\\x1b[H');
for (let row = 0; row < 60; row += 1) out('  \\x1b[38;5;' + (100 + row) + 'm● ' + row + '\\x1b[39m ' + words + ' ' + grey('│ dim') + '\\r\\n');
const rule = '─'.repeat(80);
const foot = () => ['\\x1b[38;5;' + (172 + turn % 6) + 'm✻ Working…\\x1b[39m ' + grey('(' + turn + 's · esc to interrupt)'), rule, '❯ ', rule];
out(foot().join('\\r\\n'));
setTimeout(() => setInterval(() => {
	turn += 1;
	const grows = turn % 5 === 0 ? '● ' + turn + ' ' + words + '\\r\\n' : '';
	out('\\x1b]0;' + (turn % 2 ? '⠂' : '⠐') + ' Fix the tests\\x07\\x1b[?2026h\\r\\x1b[3A\\x1b[J' + grows + foot().join('\\r\\n') + '\\x1b[?2026l');
}, 100), 1500);
`,
);

const env = { ...process.env };

for (const name of Object.keys(env))
	if (/^VEKTORA_(?:PANE|KEY|PORT|LINK)|^CLAUDE_CODE_SSE_PORT$/u.test(name))
		delete env[name];

const app = spawn(exe, [], {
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
	for (let tries = 0; !browser; tries += 1)
		try {
			browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
		} catch (error) {
			if (tries > 60) throw error;
			await sleep(250);
		}

	const page = browser
		.contexts()
		.flatMap((context) => context.pages())
		.find((one) => !one.url().startsWith('devtools'));

	page.setDefaultTimeout(15_000);
	await startTerminal(page);
	// as large as it is used
	await page.getByRole('button', { exact: true, name: 'Maximize' }).click();

	for (let at = 0; at < TERMINALS; at += 1) {
		if (at > 0) await page.keyboard.press('Control+Shift+T');
		await sleep(2500);
		await page.locator('[data-pane]:visible .xterm-screen').last().click();
		await page.keyboard.type(`node "${program.replaceAll('\\', '/')}"`);
		await page.keyboard.press('Enter');
	}
	await sleep(4000);

	const session = await browser.newBrowserCDPSession();
	const spent = async () => {
		const { processInfo } = await session.send('SystemInfo.getProcessInfo');
		const of = (type) =>
			processInfo
				.filter((one) => one.type === type)
				.reduce((sum, one) => sum + one.cpuTime, 0);

		return { gpu: of('GPU'), page: of('renderer') };
	};
	/** What both take in a while, in hundredths of a processor. */
	const measure = async () => {
		const before = await spent();
		const from = Date.now();

		await sleep(REST);

		const after = await spent();
		const share = (name) =>
			Math.round(
				((after[name] - before[name]) / (Date.now() - from)) * 100_000,
			);

		return { gpu: share('gpu'), page: share('page') };
	};
	const keyboard = await page.context().newCDPSession(page);

	// what stands still without the keyboard is measured moving
	await keyboard.send('Emulation.setFocusEmulationEnabled', {
		enabled: true,
	});
	await sleep(500);

	const figures = { asItIs: await measure() };
	const look = await page.evaluate(() => ({
		canvases: document.querySelectorAll('.xterm canvas').length,
		moving: document
			.getAnimations()
			.filter(({ playState }) => playState === 'running')
			.map((one) => one.animationName ?? 'transition'),
		signs: document.querySelectorAll('[data-sign][role="img"]').length,
		size: `${innerWidth}x${innerHeight}`,
	}));

	if (shots)
		await page.screenshot({
			path: join(shots, `working-${isPlain ? 'plain' : 'mica'}.png`),
		});
	if (process.argv.includes('--causes')) {
		const still = await page.addStyleTag({
			content: '*, ::before, ::after { animation: none !important }',
		});

		await sleep(500);
		figures.withNothingMoving = await measure();
		await still.evaluate((style) => style.remove());

		const flat = await page.addStyleTag({
			content:
				'*, ::before, ::after { backdrop-filter: none !important }',
		});

		await sleep(500);
		figures.withNoBlur = await measure();
		await flat.evaluate((style) => style.remove());

		const hidden = await page.addStyleTag({
			content: '.xterm { display: none !important }',
		});

		await sleep(500);
		figures.withNoTerminal = await measure();
		await hidden.evaluate((style) => style.remove());
	}

	console.log(JSON.stringify({ figures, look }, null, 2));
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
