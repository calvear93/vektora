// @ts-check
/**
 * Checks, in the built app, what a plain terminal tells of itself and the material of
 * the window: a program that rings the bell while the person looks at another tab
 * marks its own, a long command that fails marks it as failed (the real PowerShell
 * says how its commands end), and a window started with a material of the system is
 * made of it and lets it show through its bars.
 *
 * The app is started by this script, once for each material, with settings of its
 * own. Nothing spends tokens: no AI tool is run.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/tabs-look-real-check.mjs [--shots <dir>]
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
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9342);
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

/** Runs the app on settings of its own, and what is asked of its page. */
const withApp = async (window, run) => {
	const configDir = mkdtempSync(join(tmpdir(), 'vektora-look-'));

	writeFileSync(
		join(configDir, 'config.json'),
		JSON.stringify({
			agents: { alerts: { flash: true, notify: false, sound: false } },
			window,
		}),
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
				browser = await chromium.connectOverCDP(
					`http://127.0.0.1:${port}`,
				);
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
		await run(page);
	} finally {
		await browser?.close().catch(() => undefined);
		if (process.platform === 'win32')
			try {
				execFileSync(
					'taskkill',
					['/pid', String(app.pid), '/t', '/f'],
					{
						stdio: 'ignore',
					},
				);
			} catch {
				// it had ended already
			}
		else app.kill();
		await sleep(1500);
		// the web view lets go of its files a moment after it ends
		rmSync(configDir, {
			force: true,
			maxRetries: 10,
			recursive: true,
			retryDelay: 400,
		});
	}
};

/** What the page is made of: its mark, and what is behind its bars. */
const ground = (page) =>
	page.evaluate(() => ({
		backdrop: document.documentElement.dataset.backdrop ?? null,
		body: getComputedStyle(document.body).backgroundColor,
		root: getComputedStyle(document.documentElement).backgroundColor,
	}));
const shot = async (page, name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};

await withApp({}, async (page) => {
	const tabs = page.getByRole('tab');
	const type = async (line) => {
		await tabs.first().click();
		await page.locator('[data-pane-frame]:visible .xterm').click();
		await page.keyboard.type(line);
		await page.keyboard.press('Enter');
	};

	await page.getByRole('button', { exact: true, name: 'New tab' }).click();
	await page.waitForFunction(
		() => document.querySelectorAll('[role="tab"]').length === 2,
	);

	await check('an opaque window is the usual one', async () => {
		const made = await ground(page);

		expect(made.backdrop === null, `it is marked ${made.backdrop}`);
		expect(
			made.body !== 'rgba(0, 0, 0, 0)' ||
				made.root !== 'rgba(0, 0, 0, 0)',
			'the page has no ground',
		);

		return {};
	});

	await check(
		'a bell rung while another tab is looked at marks its tab',
		async () => {
			const mark = page
				.locator('[data-tab-id]')
				.first()
				.getByRole('img', { name: 'Waits for your answer' });

			await type('Start-Sleep 2; [Console]::Write([char]7)');
			await tabs.nth(1).click();
			await mark.waitFor();
			await shot(page, 'tabs-look-01-bell');
			await tabs.first().click();
			await mark.waitFor({ state: 'hidden' });

			return {};
		},
	);

	await check(
		'a long command that fails marks its tab as failed',
		async () => {
			const mark = page
				.locator('[data-tab-id]')
				.first()
				.getByRole('img', { name: 'Failed' });

			await type('Start-Sleep 11; cmd /c exit 3');
			await tabs.nth(1).click();
			await mark.waitFor();
			await shot(page, 'tabs-look-02-failed');

			return {};
		},
	);

	await check('a short command is not news', async () => {
		await tabs.first().click();
		await type('cmd /c exit 3');
		await tabs.nth(1).click();
		await sleep(2500);
		expect(
			(await page.locator('[data-tab-id][data-attention]').count()) === 0,
			'a short command marked its tab',
		);

		return {};
	});
});

for (const material of ['mica', 'acrylic'])
	await withApp({ backdrop: material }, async (page) => {
		await check(
			`a window of ${material} lets it show through`,
			async () => {
				const made = await ground(page);

				await shot(page, `tabs-look-03-${material}`);
				expect(
					made.backdrop === material,
					`the page is marked ${made.backdrop}`,
				);
				expect(
					made.body === 'rgba(0, 0, 0, 0)' &&
						made.root === 'rgba(0, 0, 0, 0)',
					`the page is not see-through: ${JSON.stringify(made)}`,
				);

				return made;
			},
		);
	});

/** Whether terminals let the material through, and how much the bars cover it. */
const content = (page) =>
	page.evaluate(() => ({
		bars: document.documentElement.style.getPropertyValue(
			'--app-backdrop-bars',
		),
		content: document.documentElement.dataset.backdropContent ?? null,
		sheet: getComputedStyle(
			document.querySelector('.xterm-viewport') ?? document.body,
		).backgroundColor,
	}));

await withApp(
	{ backdrop: 'mica', backdropContent: true, backdropTransparency: 70 },
	async (page) => {
		await check(
			'terminals let the material through when asked, as much as is said',
			async () => {
				const made = await content(page);

				await shot(page, 'tabs-look-04-content');
				expect(made.content === '', 'terminals are not marked');
				expect(made.bars === '30%', `the bars cover ${made.bars}`);
				expect(
					made.sheet === 'rgba(0, 0, 0, 0)',
					`the terminal paints ${made.sheet} under its text`,
				);

				return made;
			},
		);
	},
);

await withApp({ backdropContent: true }, async (page) => {
	await check('without a material, terminals stay as they are', async () => {
		const made = await content(page);

		expect(made.content === null, 'terminals are marked see-through');

		return {};
	});
});

await withApp({ backdrop: 'mica', sharedGpuProcess: true }, async (page) => {
	await check('the memory saver keeps the window opaque', async () => {
		const made = await ground(page);

		expect(made.backdrop === null, `it is marked ${made.backdrop}`);

		return {};
	});
});

const failed = results.filter(({ ok }) => !ok).length;

console.log(JSON.stringify({ failed, results }, null, 2));
process.exitCode = failed === 0 ? 0 : 1;
