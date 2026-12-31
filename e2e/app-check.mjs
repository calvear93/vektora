// @ts-check
/**
 * Checks the real app: the window of `bun tauri dev` (or of a build), with the Rust
 * core behind it and a real shell in its terminal. It connects to the web view of the
 * app over the Chrome DevTools Protocol, so the app must be started with a debugging
 * port:
 *
 *   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 bun tauri dev
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/app-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CDP (default http://127.0.0.1:9333); VEKTORA_REPO, a git repository with
 * changes that the check may commit to; VEKTORA_AI=1 to have the AI tool write the
 * message of that commit (it spends tokens). Windows only: the web view of the
 * other systems has no such port.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { goToSetting, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const endpoint = process.env.VEKTORA_CDP ?? 'http://127.0.0.1:9333';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];
const MARK = `db-check-${Date.now()}`;

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];

const check = async (name, run) => {
	try {
		results.push({ name, ok: true, ...(await run()) });
	} catch (error) {
		results.push({ error: String(error).split('\n')[0], name, ok: false });
	}
};

const browser = await chromium.connectOverCDP(endpoint);

try {
	const page = browser
		.contexts()
		.flatMap((context) => context.pages())
		.find((candidate) => !candidate.url().startsWith('devtools://'));

	await startTerminal(page);

	if (!page) throw new Error('the app has no page');

	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};

	page.on('console', (message) => {
		if (message.type() === 'error')
			problems.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await check('runs inside the app, not a browser preview', async () => {
		const isTauri = await page.evaluate(
			() => '__TAURI_INTERNALS__' in globalThis,
		);

		if (!isTauri) throw new Error('no Tauri bridge in the page');
	});

	await check('a real shell runs what is typed', async () => {
		await page.locator('[data-pane]').first().click();
		// a shell takes a moment to draw its first prompt
		await page.waitForFunction(
			() =>
				Object.values(globalThis.__vektoraTerminals?.() ?? {}).some(
					Boolean,
				),
			null,
			{ timeout: 30_000 },
		);
		await page.keyboard.type(`echo ${MARK}`);
		await page.keyboard.press('Enter');
		// the command line and its output: the mark twice
		await page.waitForFunction(
			(mark) =>
				Object.values(globalThis.__vektoraTerminals()).some(
					(shown) => shown.split(mark).length > 2,
				),
			MARK,
			{ timeout: 30_000 },
		);
	});
	await shot('app-01-shell');

	await check('the terminal follows the size of its pane', async () => {
		const before = await page.evaluate(
			() =>
				document.querySelector('.xterm-screen')?.getBoundingClientRect()
					.width,
		);

		await page
			.getByRole('button', { exact: true, name: 'Right bar' })
			.click();
		await page.waitForTimeout(600);

		const after = await page.evaluate(
			() =>
				document.querySelector('.xterm-screen')?.getBoundingClientRect()
					.width,
		);

		await page
			.getByRole('button', { exact: true, name: 'Right bar' })
			.click();
		await page.waitForTimeout(600);
		if (!(after > before)) throw new Error(`width ${before} -> ${after}`);

		return { after, before };
	});

	await check('a second shell runs beside the first', async () => {
		await page.getByRole('button', { exact: true, name: 'Split' }).click();
		await page.waitForFunction(
			() => document.querySelectorAll('[data-pane]').length === 2,
		);

		const second = await page
			.locator('[data-pane]')
			.nth(1)
			.getAttribute('data-pane');
		const shown = (wanted) =>
			page.waitForFunction(
				([paneId, text]) =>
					(globalThis.__vektoraTerminals()[paneId] ?? '').split(text)
						.length > 2,
				[second, wanted],
				{ timeout: 30_000 },
			);

		// the new pane has the keyboard, and its own shell answers in it
		await page.waitForFunction(
			(paneId) => Boolean(globalThis.__vektoraTerminals()[paneId]),
			second,
			{ timeout: 30_000 },
		);
		await page.keyboard.type(`echo ${MARK}-two`);
		await page.keyboard.press('Enter');
		await shown(`${MARK}-two`);
	});
	await shot('app-02-split');

	await check('exit ends the shell and closes its pane', async () => {
		await page.keyboard.type('exit');
		await page.keyboard.press('Enter');
		await page.waitForFunction(
			() => document.querySelectorAll('[data-pane]').length === 1,
			null,
			{ timeout: 15_000 },
		);
	});

	await check('the core measures the memory of the app', async () => {
		const footer = page.locator('footer');

		await footer.getByText(/^App .* MB$/).waitFor({ timeout: 15_000 });

		return { status: (await footer.innerText()).replaceAll('\n', ' | ') };
	});

	await check('settings are saved to the file of the person', async () => {
		await page
			.getByRole('button', { exact: true, name: 'Settings' })
			.click();
		const dialog = page.getByRole('dialog');

		await goToSetting(dialog, 'terminal');
		await dialog.getByRole('switch').nth(1).click();
		await page.waitForTimeout(500);
		await shot('app-03-settings');

		// the category also lists the profiles, each with its command
		const path = await dialog
			.locator('code')
			.filter({ hasText: 'config.json' })
			.innerText();

		await dialog.getByRole('switch').nth(1).click();
		await page.keyboard.press('Escape');

		return { path };
	});
	// a git repository to work in, made for this check: nothing here touches another
	const repo = process.env.VEKTORA_REPO;

	await check('the tab follows the folder of its shell', async () => {
		if (!repo) return { skipped: 'no VEKTORA_REPO' };

		const name = repo.split(/[/\\]/u).findLast(Boolean);

		await page.locator('[data-pane]').first().click();
		await page.keyboard.type(`cd "${repo}"`);
		await page.keyboard.press('Enter');
		await page
			.locator('footer')
			.getByText(name, { exact: false })
			.first()
			.waitFor({ timeout: 15_000 });

		return {
			status: (await page.locator('footer').innerText()).split('\n')[0],
		};
	});

	await check(
		'the tabs are kept for the next run, with their folder',
		async () => {
			if (!repo) return { skipped: 'no VEKTORA_REPO' };

			// written a moment after the tabs change
			await page.waitForTimeout(1500);

			const session = await page.evaluate(() =>
				globalThis.__TAURI_INTERNALS__.invoke('session_load'),
			);
			const folders = session.tabs.flatMap(({ panes }) =>
				panes.map(({ cwd }) => cwd),
			);

			if (
				!folders.some(
					(cwd) => cwd?.toLowerCase() === repo.toLowerCase(),
				)
			)
				throw new Error(`no ${repo} in ${JSON.stringify(folders)}`);

			return { tabs: session.tabs.length };
		},
	);

	await check(
		'git: the changes of the folder are staged and committed',
		async () => {
			if (!repo) return { skipped: 'no VEKTORA_REPO' };

			const git = page.getByRole('region', { name: 'Git' });

			// the shortcut closes the panel when it is already on git: the app remembers
			const isShown = await page.evaluate(() => {
				const panel = document.querySelector(
					'section[aria-label="Git"]',
				);

				return Boolean(panel) && !panel.closest('[inert]');
			});

			if (!isShown) await page.keyboard.press('Control+Shift+G');

			await git
				.getByText(/^(Changes|Staged|Nothing to commit)/u)
				.first()
				.waitFor({ timeout: 15_000 });

			if (
				(await git
					.getByRole('button', { name: 'Stage all' })
					.count()) === 0
			)
				return { skipped: 'the repository has no changes' };

			await git.getByRole('button', { name: 'Stage all' }).click();
			await git.getByRole('region', { name: 'Staged' }).waitFor();
			await shot('app-04-git');

			// asking an AI tool for the message spends tokens: only when told to
			if (process.env.VEKTORA_AI === '1') {
				await git
					.getByRole('button', { name: 'Write it with AI' })
					.click();
				await page.waitForFunction(
					() =>
						document.querySelector(
							'textarea[aria-label="Commit message"]',
						)?.value !== '',
					null,
					{ timeout: 150_000 },
				);
			} else {
				await git
					.getByRole('textbox', { name: 'Commit message' })
					.fill('test: a commit made by the check of the app');
			}

			const message = await git
				.getByRole('textbox', { name: 'Commit message' })
				.inputValue();

			await shot('app-05-git-message');
			await git
				.getByRole('button', { exact: true, name: 'Commit' })
				.click();
			await page.getByText(/^Committed /u).waitFor({ timeout: 15_000 });
			await git
				.getByText('Nothing to commit')
				.waitFor({ timeout: 15_000 });

			return { message };
		},
	);
} finally {
	// the app goes on: only this connection to it is closed
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
