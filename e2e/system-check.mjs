// @ts-check
/**
 * Checks, in the real app, what reaches it from the system: started with a folder
 * ("Open with Vektora") it opens that folder; a second Vektora started with another folder
 * hands it to the one that runs, and ends; the panes of a tab come back arranged as
 * they were after a restart; the tray icon is made without a complaint, and does
 * not keep the app alive once its last window closes. This
 * check starts the app itself, on settings of its own:
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<vektora.exe> \
 *     VEKTORA_SCRATCH=<an empty folder> node e2e/system-check.mjs
 *
 * Env: VEKTORA_CDP_PORT (default 9334). The menu of the tray, a drop from the file
 * manager and its right click need the desktop of a person: they are not checked.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const scratch = process.env.VEKTORA_SCRATCH;
const port = process.env.VEKTORA_CDP_PORT ?? '9334';

if (!exe || !scratch) {
	console.error('VEKTORA_EXE and VEKTORA_SCRATCH are needed');
	process.exit(2);
}

const settings = join(scratch, 'settings');
const alpha = join(scratch, 'alpha-project');
const beta = join(scratch, 'beta-project');

rmSync(settings, { force: true, recursive: true });
for (const folder of [settings, alpha, beta])
	mkdirSync(folder, { recursive: true });

const results = [];
const complaints = [];

const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 6).join(' / '),
			name,
			ok: false,
		});
	}
};

const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Starts a Vektora on the settings of the check, with what it is given. */
const start = (args, debugs) => {
	const child = spawn(exe, args, {
		env: {
			...process.env,
			// the theme of the app is written in the folder of Claude: not in the one of the person
			CLAUDE_CONFIG_DIR: join(settings, 'claude'),
			VEKTORA_CONFIG_DIR: settings,
			...(debugs && {
				WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
			}),
		},
		stdio: ['ignore', 'ignore', 'pipe'],
	});

	child.stderr.on('data', (data) => complaints.push(String(data)));

	return child;
};

const ended = (child, within) =>
	new Promise((resolve) => {
		const timer = setTimeout(() => resolve(null), within);

		child.once('exit', (code) => {
			clearTimeout(timer);
			resolve(code);
		});
	});

/** The page of the window of the app, once it answers. */
const attach = async () => {
	for (let attempt = 0; attempt < 40; attempt++) {
		try {
			const browser = await chromium.connectOverCDP(
				`http://127.0.0.1:${port}`,
			);
			const page = browser
				.contexts()
				.flatMap((context) => context.pages())
				.find((one) => !one.url().startsWith('devtools'));

			if (page) return { browser, page };

			await browser.close();
		} catch {
			// not up yet
		}

		await sleep(500);
	}

	throw new Error('the app did not answer');
};

const frames = (page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('[data-pane-frame]')].map((frame) => {
			const box = frame.getBoundingClientRect();

			return {
				bottom: Math.round(box.bottom),
				left: Math.round(box.left),
				right: Math.round(box.right),
				top: Math.round(box.top),
			};
		}),
	);

/** The content at 120 %: at 100 % it is drawn a tenth larger than what the settings say. */
const TWO_STEPS = 1.32;

/** Side by side at the top, and one under the two of them. */
const isGrid = ([first, second, third]) =>
	Boolean(first && second && third) &&
	second.left >= first.right - 1 &&
	second.top === first.top;

let app = start([alpha], true);

try {
	let { browser, page } = await attach();

	await check('started with a folder, it opens that folder', async () => {
		await page.getByRole('tab').first().waitFor({ timeout: 30_000 });
		await page.waitForFunction(
			() => document.body.innerText.includes('alpha-project'),
			null,
			{ timeout: 20_000 },
		);
		expect(
			(await page.getByRole('tab').count()) === 1,
			'expected the one tab of the folder',
		);
	});

	await check(
		'a second Vektora hands its folder to the one that runs, and ends',
		async () => {
			const second = start([beta], false);
			const code = await ended(second, 15_000);

			if (code === null) second.kill();

			expect(code === 0, `the second Vektora did not end (${code})`);
			await page.waitForFunction(
				() => document.querySelectorAll('[role="tab"]').length === 2,
				null,
				{ timeout: 20_000 },
			);
			await page.waitForFunction(
				() => document.body.innerText.includes('beta-project'),
				null,
				{ timeout: 20_000 },
			);
		},
	);

	let before = [];

	await check('a tab is split into a grid of panes', async () => {
		await page.locator('[data-pane] .xterm').last().click();
		await page.keyboard.press('Control+Shift+D');
		await page.waitForFunction(
			() => document.querySelectorAll('[data-pane-frame]').length === 2,
		);
		await page.keyboard.press('Control+Shift+K');
		await page.getByRole('combobox').fill('Split the terminal down');
		await page.keyboard.press('Enter');
		await page.waitForFunction(
			() => document.querySelectorAll('[data-pane-frame]').length === 3,
		);
		before = await frames(page);
		expect(
			before[2].top >= before[1].bottom - 1 &&
				before[2].left === before[1].left,
			`the third pane is not under the second: ${JSON.stringify(before)}`,
		);
	});

	const contentZoom = (page) =>
		page.evaluate(() =>
			Number(
				document
					.querySelector('[data-workspace]')
					.style.getPropertyValue('--content-zoom'),
			),
		);

	await check(
		'the wheel with Ctrl zooms a real terminal, not the interface',
		async () => {
			const tab = () =>
				page
					.locator('[data-tab-id]')
					.first()
					.evaluate((node) => node.getBoundingClientRect().height);
			const before = await tab();
			const pane = await page
				.locator('[data-pane-frame]')
				.first()
				.boundingBox();

			// the pane was just dropped in its place: while that is drawn, what is
			// under the pointer is the page itself
			await page.waitForFunction(
				([x, y]) =>
					document
						.elementFromPoint(x, y)
						?.closest('[data-workspace]') !== null,
				[pane.x + 60, pane.y + 60],
			);
			await page.mouse.move(pane.x + 60, pane.y + 60);
			await page.keyboard.down('Control');
			await page.mouse.wheel(0, -100);
			await page.mouse.wheel(0, -100);
			await page.keyboard.up('Control');
			await page.waitForFunction(
				(wanted) =>
					Number(
						document
							.querySelector('[data-workspace]')
							.style.getPropertyValue('--content-zoom'),
					) === wanted,
				TWO_STEPS,
			);
			expect((await tab()) === before, 'the tabs changed their size');
		},
	);

	await check('the grid comes back after a restart', async () => {
		// the session is kept a moment after it changes
		await sleep(2500);
		await browser.close();
		app.kill();
		await ended(app, 10_000);
		await sleep(1500);

		app = start([], true);
		({ browser, page } = await attach());
		await page.waitForFunction(
			() => document.querySelectorAll('[role="tab"]').length === 2,
			null,
			{ timeout: 30_000 },
		);
		await page.waitForFunction(
			() => document.querySelectorAll('[data-pane-frame]').length === 3,
			null,
			{ timeout: 20_000 },
		);

		const after = await frames(page);

		expect(
			after[2].top >= after[1].bottom - 1 &&
				after[2].left === after[1].left &&
				after[1].left >= after[0].right - 1,
			`the panes came back otherwise: ${JSON.stringify(after)}`,
		);
		expect(isGrid(after) === isGrid(before), 'the grid changed');
		// the zoom of the content is a setting: it is there again
		expect(
			(await contentZoom(page)) === TWO_STEPS,
			`the content came back at ${await contentZoom(page)}`,
		);
	});

	await check('the tray icon is made without a complaint', async () => {
		expect(
			!complaints.join('').includes('tray icon'),
			complaints.join('').slice(0, 300),
		);
	});

	await check(
		'closing the last window ends the app, its tray icon with it',
		async () => {
			await page
				.getByRole('button', { exact: true, name: 'Close' })
				.click();
			// asked only when something runs in the window: answered when it is
			await page
				.getByRole('button', { exact: true, name: 'Close the window' })
				.click({ timeout: 2500 })
				.catch(() => undefined);

			const code = await ended(app, 15_000);

			expect(code !== null, 'the app outlived its last window');
		},
	);

	await browser.close().catch(() => undefined);
} finally {
	app.kill();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, results, complaints }, null, 2),
);
process.exit(failed.length > 0 ? 1 : 0);
