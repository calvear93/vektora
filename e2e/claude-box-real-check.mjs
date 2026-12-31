#!/usr/bin/env node
// @ts-check
/**
 * Checks, in the real app with the real Claude Code, that the box a person writes in
 * stays whole: after answers full of letters whose width the console of Windows may count
 * its own way (accents written apart, flags, families), and while its terminal changes
 * size. Each time a text of two lines is written, and the screen is read.
 *
 * Claude speaks to a server of this check that imitates its API and works with settings
 * of its own: nothing is sent, no tokens are spent, and nothing of the person is read or
 * written.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/claude-box-real-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CDP_PORT (9398).
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { claudeEnv, claudeHome, serveClaude } from './claude-api.lib.mjs';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9398);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });
// without its own console beside it, the app runs in the one of Windows: what is checked
// then is not what is installed
if (
	process.platform === 'win32' &&
	!existsSync(join(dirname(process.env.VEKTORA_EXE ?? ''), 'conpty.dll'))
)
	console.warn(
		'There is no conpty.dll beside VEKTORA_EXE: this is the console of Windows, where it is known to fail',
	);

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
const root = mkdtempSync(join(tmpdir(), 'vektora-box-'));
const work = join(root, 'AI.Harness.Demo');
const config = join(root, 'config');
const claude = join(root, 'claude');
/** What Windows, the terminal and Claude have to count alike. */
const KINDS = {
	'plain letters': 'ab',
	'accents written apart': 'e\u0301',
	flags: '🇨🇱',
	families: '👨‍👩‍👧',
	keycaps: '1️⃣',
	'letters of several marks': 'क्षि',
};
let said = 'ab';

mkdirSync(work, { recursive: true });
mkdirSync(config);
writeFileSync(join(work, 'AGENTS.md'), '# Demo\n\nA harness to try.\n');
claudeHome(claude, work);
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({
		harnessRoots: [{ path: root, pattern: 'AI.Harness.*' }],
		window: { railOffered: true },
	}),
);

/** Wider than the screen, so its cells are cut into rows. */
const TABLE = [
	'| Name | What it says | What it means |',
	'| --- | --- | --- |',
	...Array.from(
		{ length: 12 },
		(_, at) =>
			`| row ${at} | ${'médico «sí» '.repeat(6)} | ${'one more word '.repeat(8)} |`,
	),
].join('\n');

const api = await serveClaude(() => ({
	// longer than the screen, with rows that fill it
	text:
		said === 'table'
			? TABLE
			: Array.from(
					{ length: 14 },
					(_, at) => `${'x'.repeat(at)} ${said.repeat(130)}`,
				).join('\n\n'),
}));
const env = { ...process.env, ...claudeEnv(api.url, claude) };

for (const name of Object.keys(env))
	if (/^VEKTORA_(?:PANE|KEY|PORT|LINK)|^CLAUDE_CODE_SSE_PORT$/u.test(name))
		delete env[name];

const app = spawn(process.env.VEKTORA_EXE ?? '', [], {
	stdio: 'ignore',
	env: {
		...env,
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

	/** The rows as they are drawn: the text of a terminal joins the ones that go on. */
	const lines = () =>
		page.evaluate(() =>
			[
				...[...document.querySelectorAll('.xterm-rows')].findLast(
					(one) => one.getBoundingClientRect().width > 0,
				).children,
			].map((row) => row.textContent.replaceAll('\u00A0', ' ').trimEnd()),
		);

	/** Takes room from the terminal, as a bar over it or a wider panel does. */
	const take = async (rows, columns = 0) => {
		await page.evaluate(
			([block, inline]) => {
				const holder = [
					...document.querySelectorAll('.xterm'),
				].findLast((one) => one.getBoundingClientRect().width > 0)
					.parentElement.parentElement;

				holder.style.boxSizing = 'border-box';
				holder.style.paddingBlockEnd = `${block}px`;
				holder.style.paddingInlineEnd = `${inline}px`;
			},
			[rows * 20, columns * 10],
		);
	};

	await startTerminal(page);
	await page.keyboard.press('Control+Shift+K');
	await sleep(400);
	await page.keyboard.type('Start Demo');
	await page.locator('[role="option"]').getByText('Demo').first().waitFor();
	await page.keyboard.press('Enter');
	await page.locator('[data-agent-bar]').waitFor();
	await sleep(4000);
	await page.locator('[data-pane]:visible .xterm-screen').last().click();

	const ask = async (letters) => {
		said = letters;
		await page.keyboard.type('go', { delay: 5 });
		await page.keyboard.press('Enter');
		await sleep(2300);
	};

	/** The rows around what is written. */
	const boxOf = (rows) => {
		const at = rows.findLastIndex((row) => row.includes('alpha one'));

		return at === -1
			? rows.slice(-12)
			: rows.slice(Math.max(at - 2, 0), at + 5);
	};
	/** Goes through the modes: the row under the box is written again, with what is in it. */
	const changeMode = async () => {
		for (let times = 0; times < 5; times++) {
			await page.keyboard.press('Shift+Tab');
			await sleep(times % 2 ? 30 : 180);
		}
	};
	const cases = [
		...Object.entries(KINDS).map(([name, letters]) => [
			name,
			() => ask(letters),
		]),
		[
			'shorter and back',
			async () => {
				await take(3);
				await sleep(500);
				await take(0);
			},
		],
		[
			'taller, a row at a time',
			async () => {
				await take(6);
				await sleep(400);
				for (let rows = 5; rows >= 0; rows--) {
					await take(rows);
					await sleep(150);
				}
			},
		],
		[
			'narrower and back',
			async () => {
				await take(0, 20);
				await sleep(500);
				await take(0);
			},
		],
		[
			'both at once, twice',
			async () => {
				await take(4, 25);
				await sleep(130);
				await take(1, 5);
				await sleep(130);
				await take(0);
			},
		],
		['a table wider than the screen', () => ask('table')],
		[
			'a table, and another size as it ends',
			async () => {
				await ask('table');
				await take(4, 25);
				await sleep(130);
				await take(0);
			},
		],
		['the mode changed while it is written', () => sleep(0), changeMode],
		[
			'a session with a name',
			async () => {
				await page.keyboard.type('/rename a session of mine', {
					delay: 5,
				});
				await sleep(300);
				await page.keyboard.press('Enter');
				await sleep(1200);
			},
		],
		['with a name, the mode changed', () => sleep(0), changeMode],
		['with a name, a table and the mode', () => ask('table'), changeMode],
		[
			'with a name, the size and the mode',
			async () => {
				await take(4, 25);
				await sleep(130);
				await take(0);
			},
			changeMode,
		],
	];

	for (const [name, change, meanwhile] of cases) {
		const [first, second] = ['alpha one two', 'omega three four'];

		await change();
		await sleep(400);
		await page.keyboard.type(first, { delay: 5 });
		await page.keyboard.press('Shift+Enter');
		await page.keyboard.type(second, { delay: 5 });
		await meanwhile?.();
		// before anything that is broken has the time to be drawn again
		await sleep(250);

		const early = boxOf(await lines());

		await sleep(1000);

		const late = boxOf(await lines());
		const isWhole = (rows) => {
			const at = rows.findLastIndex((row) => row.includes('alpha'));

			return (
				at > 0 &&
				/^❯\s+alpha one two$/u.test(rows[at]) &&
				/^\s+omega three four$/u.test(rows[at + 1] ?? '') &&
				// it has the name of the session, when it has one
				/^─+(?: \S.* ─*)?$/u.test(rows[at - 1] ?? '') &&
				/^─+$/u.test(rows[at + 2] ?? '')
			);
		};

		if (shots)
			await page.screenshot({
				path: join(shots, `box-${results.length}.png`),
			});
		results.push({
			name,
			ok: isWhole(early) && isWhole(late),
			...(isWhole(early) ? {} : { early }),
			...(isWhole(late) ? {} : { late }),
		});
		// twice, as Claude says how to: what is written goes away
		await page.keyboard.press('Control+U');
		await page.keyboard.press('Backspace');
		await page.keyboard.press('Control+U');
		await page.keyboard.press('Backspace');
		await sleep(300);
	}
} catch (error) {
	results.push({ name: 'the check itself', ok: false, error: String(error) });
} finally {
	await browser?.close().catch(() => undefined);
	api.close();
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
