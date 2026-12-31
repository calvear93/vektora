// @ts-check
/**
 * Checks, in the built app, the settings that were only in the file before: the shape
 * of the cursor, the integration with the shell, how long a long command is, the
 * instructions of a commit message, the repositories that are trusted and where the
 * buttons of the window sit. Each is changed in the dialog and read back from the
 * file of the settings, and what can be seen is looked at.
 *
 * The app is started by this script, with settings of its own. Nothing spends
 * tokens: no AI tool is run.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/settings-real-check.mjs [--shots <dir>]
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
import { applySettings, goToSetting, leaveSettings, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9345);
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
const withApp = async (seed, run) => {
	const configDir = mkdtempSync(join(tmpdir(), 'vektora-look-'));

	writeFileSync(join(configDir, 'config.json'), JSON.stringify(seed));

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
		await run(page, () =>
			JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf8')),
		);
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

const shot = async (page, name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};
const TRUSTED = ['D:\\Work\\one-repo', 'D:\\Work\\another-repo'];

await withApp(
	{ git: { trustedRepositories: TRUSTED } },
	async (page, readConfig) => {
		const settings = page.getByRole('dialog');
		/** Applies, and waits for the file of the settings to hold what is asked. */
		const saved = async (isThere, message) => {
			await applySettings(page);
			for (let tries = 0; tries < 20; tries += 1) {
				if (isThere(readConfig())) return;

				await sleep(250);
			}

			throw new Error(
				`${message}: ${JSON.stringify(readConfig()).slice(0, 400)}`,
			);
		};
		const open = async (name) => {
			if ((await settings.count()) === 0)
				await page
					.getByRole('button', { exact: true, name: 'Settings' })
					.click();
			await goToSetting(settings, name);
		};
		const terminal = page.locator('[data-pane-frame]:visible .xterm');

		await terminal.click();
		await sleep(1500);

		await check('the cursor takes the shape that is chosen', async () => {
			expect(
				(await terminal.locator('.xterm-cursor-block').count()) > 0,
				'the cursor does not start as a block',
			);
			await open('terminalFont/cursor');
			await settings
				.getByRole('radiogroup', { name: 'Cursor shape' })
				.getByRole('radio', { name: 'Bar' })
				.click();
			await saved(
				(config) => config.terminal.cursorStyle === 'bar',
				'the shape was not saved',
			);
			await shot(page, 'settings-real-01-terminal');
			await leaveSettings(page);
			await terminal.click();
			await terminal.locator('.xterm-cursor-bar').waitFor();

			return {};
		});

		await check(
			'the shell integration and a long command are saved',
			async () => {
				await open('shells');

				const integration = settings.getByRole('switch', {
					name: 'Shell integration',
				});

				await integration.scrollIntoViewIfNeeded();
				expect(await integration.isChecked(), 'it does not start on');
				await integration.uncheck();

				await open('notifications');

				const long = settings.getByRole('spinbutton', {
					name: 'A long command',
				});

				await long.fill('45');
				await long.press('Tab');
				await saved(
					({ terminal: kept }) =>
						kept.shellIntegration === false &&
						kept.longCommandSeconds === 45,
					'they were not saved',
				);
				await open('shells');
				await integration.check();

				return {};
			},
		);

		await check(
			'the instructions of a commit message are saved',
			async () => {
				await open('git/commits');

				const prompt = settings.getByRole('textbox', {
					name: 'Instructions for the commit message',
				});

				await prompt.scrollIntoViewIfNeeded();
				await prompt.fill('One line, in Spanish. {diff}');
				await prompt.press('Tab');
				await saved(
					({ git }) =>
						git.commitPrompt === 'One line, in Spanish. {diff}',
					'they were not saved',
				);

				return {};
			},
		);

		await check(
			'a repository stops being trusted, and only that one',
			async () => {
				await open('git/trust');
				await settings
					.getByText(TRUSTED[1], { exact: true })
					.scrollIntoViewIfNeeded();
				await shot(page, 'settings-real-02-workspace');
				await settings
					.getByRole('button', {
						name: `Stop trusting: ${TRUSTED[0]}`,
					})
					.click();
				await saved(
					({ git }) =>
						git.trustedRepositories.length === 1 &&
						git.trustedRepositories[0] === TRUSTED[1],
					'the list is not what it should be',
				);
				expect(
					(await settings
						.getByText(TRUSTED[0], { exact: true })
						.count()) === 0,
					'it is still listed',
				);

				return {};
			},
		);

		await check(
			'the buttons of the window go to the side that is chosen',
			async () => {
				const close = page
					.locator('header [data-variant] button')
					.last();
				const width = await page.evaluate(() => innerWidth);
				const before = (await close.boundingBox()).x;

				expect(
					before > width / 2,
					`they do not start at the end: ${before}`,
				);
				await open('appearance/window');

				const sides = settings.getByRole('radiogroup', {
					name: 'Window buttons',
				});

				await sides.scrollIntoViewIfNeeded();
				await sides.getByRole('radio', { name: 'Left' }).click();
				await saved(
					({ window }) => window.controls === 'start',
					'the side was not saved',
				);
				await leaveSettings(page);
				await shot(page, 'settings-real-03-buttons');

				const after = (
					await page
						.locator('header [data-variant] button')
						.first()
						.boundingBox()
				).x;

				expect(
					after < width / 2,
					`they did not move to the start: ${after}`,
				);

				return {};
			},
		);
	},
);

const failed = results.filter(({ ok }) => !ok).length;

console.log(JSON.stringify({ failed, results }, null, 2));
process.exitCode = failed === 0 ? 0 : 1;
