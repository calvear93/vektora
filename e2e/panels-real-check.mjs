// @ts-check
/**
 * Checks, in the built app, that a terminal taken to a panel goes on as it was: the same
 * shell, with what it had written and what it runs, there and back among the tabs; and
 * that what it holds is still there with another tab on show.
 *
 * The app is started by this script, with settings and folders of its own. Nothing
 * spends tokens: no AI tool is run. Windows only.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/panels-real-check.mjs [--shots <dir>]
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
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9352);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (!exe) throw new Error('VEKTORA_EXE says which app is checked');
if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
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

const root = mkdtempSync(join(tmpdir(), 'vektora-panels-'));
const configDir = join(root, 'config');

mkdirSync(configDir);
writeFileSync(
	join(configDir, 'config.json'),
	JSON.stringify({ window: { railOffered: true } }),
);

const app = spawn(exe, [], {
	env: {
		...process.env,
		// the theme of the app is written in the folder of Claude: not in the one of the person
		CLAUDE_CONFIG_DIR: join(configDir, 'claude'),
		VEKTORA_CONFIG_DIR: configDir,
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
	},
	stdio: 'ignore',
});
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
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const bottom = page.locator('[data-bar="bottom"]');
	const shown = () =>
		page.evaluate(() =>
			Object.values(globalThis.__vektoraTerminals?.() ?? {}).join('\n'),
		);
	/** Waits for the terminals to say something; gives what was found. */
	const says = async (pattern) => {
		for (let tries = 0; tries < 80; tries += 1) {
			const found = pattern.exec(await shown());

			if (found) return found;

			await sleep(150);
		}

		throw new Error(`no terminal says ${pattern}`);
	};
	/** The last number of the count that runs. */
	const count = async () =>
		Math.max(
			-1,
			...[...(await shown()).matchAll(/tick-(\d+)/gu)].map(([, at]) =>
				Number(at),
			),
		);
	const goesOn = async (from) => {
		for (let tries = 0; tries < 40; tries += 1) {
			if ((await count()) > from + 2) return;

			await sleep(200);
		}

		throw new Error(`the count stopped at ${await count()}`);
	};

	page.setDefaultTimeout(15_000);
	await startTerminal(page);
	await sleep(2500);
	await page.keyboard.type(
		'$n = 0; "shell-$PID-start"; while ($true) { "tick-$n"; $n++; Start-Sleep -Milliseconds 200 }',
	);
	await page.keyboard.press('Enter');

	let pid;

	await check('a count runs in a tab', async () => {
		[, pid] = await says(/shell-(\d+)-start/u);
		await goesOn(0);
	});

	await check('taken below, it goes on in the same shell', async () => {
		const from = await count();

		await page.getByRole('tab').first().click({ button: 'right' });
		await page
			.getByRole('menuitem', { exact: true, name: 'Move to' })
			.click();
		await page
			.getByRole('menuitem', { name: 'Move to the bottom bar' })
			.click();
		await bottom.locator('.xterm').waitFor();
		await goesOn(from);
		await shot('1-below');
		expect(
			(await shown()).includes(`shell-${pid}-start`),
			'what it had written is lost',
		);
	});

	await check('it stays on show with another tab', async () => {
		await page.keyboard.press('Control+Shift+T');
		await page.getByRole('tab').first().waitFor();
		await sleep(1500);

		const from = await count();

		expect(
			await bottom.locator('.xterm').isVisible(),
			'it is out of sight',
		);
		await goesOn(from);
		await shot('2-beside');
	});

	await check('back among the tabs, it is still the same', async () => {
		const from = await count();

		await bottom
			.locator('[data-bar-item]')
			.first()
			.click({ button: 'right' });
		await page
			.getByRole('menuitem', { name: 'Move back to the tabs' })
			.click();
		await bottom.locator('.xterm').waitFor({ state: 'hidden' });
		await goesOn(from);
		await shot('3-back');
		// it is stopped, and the shell says who it is
		await page.locator('[data-pane]:visible .xterm').first().click();
		await page.keyboard.press('Control+C');
		await sleep(600);
		await page.keyboard.type('"again-$PID-end"');
		await page.keyboard.press('Enter');

		await sleep(4000);
		await shot('4-stopped');

		const [, now] = await says(/again-(\d+)-end/u);

		expect(now === pid, `it was ${pid}, and is ${now}`);
	});
} catch (error) {
	results.push({ error: String(error), name: 'the app', ok: false });
} finally {
	await browser?.close().catch(() => undefined);

	// only the app this check started is ended, with what it started
	try {
		execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], {
			stdio: 'ignore',
		});
	} catch {
		// it had ended already
	}
	await sleep(1500);
	// the web view lets go of its files a moment after it ends
	rmSync(root, {
		force: true,
		maxRetries: 10,
		recursive: true,
		retryDelay: 400,
	});
}

console.log(JSON.stringify({ results }, null, 2));
if (results.some(({ ok }) => !ok)) process.exit(1);
