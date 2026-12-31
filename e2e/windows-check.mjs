// @ts-check
/**
 * Checks, in the real app, the windows a tab can be taken out to: a tab with a
 * command still running moves to a window of its own and back without the command
 * stopping, a window that closes ends what runs in it, and a real file is opened
 * from the tree, changed and saved. It connects to the web views of the app over the
 * Chrome DevTools Protocol:
 *
 *   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 vektora.exe
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/windows-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CDP (default http://127.0.0.1:9333); VEKTORA_REPO, a folder with a
 * `README.md` the check may write to. Windows only. The tab is moved through its
 * menu: a pointer driven over the protocol is not the pointer of the system, which
 * is the one the core reads to know what window a tab is dropped on.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { showFiles, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const endpoint = process.env.VEKTORA_CDP ?? 'http://127.0.0.1:9333';
const repo = process.env.VEKTORA_REPO;

// it is written in: never the repository these checks are of
if (repo && import.meta.dirname.startsWith(resolve(repo)))
	throw new Error(
		'VEKTORA_REPO is written in: give a repository made for it',
	);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];
const MARK = `db-win-${Date.now()}`;

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];

const check = async (name, run) => {
	try {
		results.push({ name, ok: true, ...(await run()) });
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 2).join(' '),
			name,
			ok: false,
		});
	}
};

const sleep = (time) => new Promise((resolve) => setTimeout(resolve, time));

/** How many `ping` run on this machine: the command the check leaves running. */
const pings = () =>
	execFileSync('tasklist', [
		'/FI',
		'IMAGENAME eq PING.EXE',
		'/FO',
		'CSV',
		'/NH',
	])
		.toString()
		.split('\n')
		.filter((line) => line.toUpperCase().includes('PING.EXE')).length;

const browser = await chromium.connectOverCDP(endpoint);

try {
	const pages = () =>
		browser
			.contexts()
			.flatMap((context) => context.pages())
			.filter((candidate) => !candidate.url().startsWith('devtools://'));
	const label = (page) =>
		page.evaluate(
			() => globalThis.__TAURI_INTERNALS__.metadata.currentWindow.label,
		);
	const windowOf = async (wanted, timeout = 20_000) => {
		const until = Date.now() + timeout;

		while (Date.now() < until) {
			for (const page of pages())
				if (
					await label(page).then(
						(name) => wanted(name),
						() => false,
					)
				)
					return page;
			await sleep(200);
		}

		throw new Error('the window did not open');
	};
	const watch = (page) => {
		page.on('console', (message) => {
			if (message.type() === 'error')
				problems.push(`console: ${message.text()}`);
		});
		page.on('pageerror', (error) =>
			problems.push(`page: ${error.message}`),
		);
	};
	/** What the terminals of a window show. */
	const shown = (page) =>
		page.evaluate(() =>
			Object.values(globalThis.__vektoraTerminals?.() ?? {}).join('\n'),
		);
	/** How many answers of the ping a window shows. */
	const ticks = async (page) =>
		(await shown(page)).split('127.0.0.1').length - 1;
	const moveTab = async (page, item) => {
		await page.getByRole('tab').first().click({ button: 'right' });
		// the places a tab goes to are behind one row of its menu
		await page
			.getByRole('menuitem', { exact: true, name: 'Move to' })
			.click();
		await page.getByRole('menuitem', { name: item }).click();
	};
	const main = await windowOf((name) => name === 'main');
	const before = pings();

	watch(main);
	main.setDefaultTimeout(20_000);
	await startTerminal(main);

	await check('a command is left running in a tab', async () => {
		await main.locator('[data-pane]').first().click();
		await main.waitForFunction(
			() =>
				Object.values(globalThis.__vektoraTerminals?.() ?? {}).some(
					Boolean,
				),
			null,
			{ timeout: 30_000 },
		);
		await main.keyboard.type(`echo ${MARK}`);
		await main.keyboard.press('Enter');
		await main.keyboard.type('ping -t 127.0.0.1');
		await main.keyboard.press('Enter');
		await main.waitForFunction(
			() =>
				Object.values(globalThis.__vektoraTerminals())
					.join('')
					.split('127.0.0.1').length > 3,
			null,
			{ timeout: 30_000 },
		);

		if (pings() !== before + 1)
			throw new Error(`pings: ${before} -> ${pings()}`);
	});

	let other;

	await check(
		'the tab moves to a window of its own, and its command goes on there',
		async () => {
			const had = await ticks(main);

			await moveTab(main, 'Move to a new window');
			other = await windowOf((name) => name !== 'main');
			watch(other);
			other.setDefaultTimeout(20_000);
			await other.getByRole('tab').first().waitFor();
			// what was on its screen came with it
			await other.waitForFunction(
				(mark) =>
					Object.values(globalThis.__vektoraTerminals?.() ?? {})
						.join('')
						.includes(mark),
				MARK,
			);

			const arrived = await ticks(other);

			await sleep(3500);

			const later = await ticks(other);

			if (shots)
				await other.screenshot({
					path: join(shots, 'win-01-detached.png'),
				});
			if (!(arrived >= had))
				throw new Error(
					`answers lost on the way: ${had} -> ${arrived}`,
				);
			if (!(later > arrived))
				throw new Error(`the command stopped: ${arrived} -> ${later}`);
			if ((await main.getByRole('tab').count()) !== 0)
				throw new Error('the tab is still in the main window');
			if (pings() !== before + 1)
				throw new Error('the command was started again or ended');

			return { arrived, had, later, window: await label(other) };
		},
	);

	await check(
		'a window of its own starts with its side bars closed',
		async () => {
			// its tabs keep their column; the bars of the views are the ones closed
			const open = await other
				.locator('aside[data-side][data-open]')
				.count();

			if (open !== 0) throw new Error(`${open} bars open`);
		},
	);

	await check(
		'the tab goes back to the main window, and the other window closes',
		async () => {
			const had = await ticks(other);

			await moveTab(other, 'Move to the main window');
			await main.getByRole('tab').first().waitFor();
			await main.waitForFunction(
				(mark) =>
					Object.values(globalThis.__vektoraTerminals?.() ?? {})
						.join('')
						.includes(mark),
				MARK,
			);

			const arrived = await ticks(main);

			await sleep(3500);

			const later = await ticks(main);
			const until = Date.now() + 10_000;

			while (pages().length > 1 && Date.now() < until) await sleep(200);

			if (shots)
				await main.screenshot({
					path: join(shots, 'win-02-returned.png'),
				});
			if (pages().length !== 1)
				throw new Error(`${pages().length} windows are open`);
			if (!(arrived >= had))
				throw new Error(
					`answers lost on the way: ${had} -> ${arrived}`,
				);
			if (!(later > arrived))
				throw new Error(`the command stopped: ${arrived} -> ${later}`);
			// closing the window it left did not end it
			if (pings() !== before + 1)
				throw new Error(`pings: ${pings() - before}`);

			return { arrived, had, later };
		},
	);

	await check('closing a window ends what runs in it', async () => {
		await moveTab(main, 'Move to a new window');
		other = await windowOf((name) => name !== 'main');
		await other.getByRole('tab').first().waitFor();
		await sleep(1500);
		if (pings() !== before + 1)
			throw new Error('the command did not get there');
		await other.getByRole('button', { exact: true, name: 'Close' }).click();
		// a command runs in it: closing asks first, and names it
		await other
			.getByRole('alertdialog', { name: 'Close this window?' })
			.getByText(/It ends what is running/u)
			.waitFor();
		await other.getByRole('button', { name: 'Close the window' }).click();

		const until = Date.now() + 10_000;

		while ((pages().length > 1 || pings() !== before) && Date.now() < until)
			await sleep(200);

		if (pages().length !== 1) throw new Error('the window is still open');
		if (pings() !== before)
			throw new Error(`pings left running: ${pings() - before}`);
	});

	if (repo)
		await check(
			'a real file is opened from the tree, changed and saved',
			async () => {
				const line = `<!-- ${MARK} -->`;

				await main
					.getByRole('button', { name: 'New terminal' })
					.first()
					.click();
				await main.locator('[data-pane]').first().click();
				await main.waitForFunction(
					() =>
						Object.values(
							globalThis.__vektoraTerminals?.() ?? {},
						).some(Boolean),
					null,
					{ timeout: 30_000 },
				);
				await main.keyboard.type(`cd "${repo}"`);
				await main.keyboard.press('Enter');
				await showFiles(main);
				await main.locator('[data-pane]').first().click();

				if (
					(await main
						.locator('aside[data-side="left"][data-open]')
						.count()) === 0
				)
					await main.keyboard.press('Control+Shift+E');

				const tree = main.getByRole('tree');

				await tree
					.getByRole('treeitem', { exact: true, name: 'README.md' })
					.dblclick({ timeout: 30_000 });
				await main.getByRole('radio', { name: 'Source' }).click();
				await main
					.getByRole('button', { exact: true, name: 'Edit' })
					.click();

				const content = main.locator('[data-code-viewer] .cm-content');

				await content.click();
				await main.keyboard.press('Control+End');
				await main.keyboard.type(`\n${line}`);
				await main
					.getByText('Not saved', { exact: true })
					.first()
					.waitFor();
				await main.keyboard.press('Control+S');
				await main
					.getByText('Not saved', { exact: true })
					.first()
					.waitFor({ state: 'detached' });
				if (shots)
					await main.screenshot({
						path: join(shots, 'win-03-file.png'),
					});

				const saved = readFileSync(join(repo, 'README.md'), 'utf8');

				if (!saved.includes(line))
					throw new Error(
						'the file on disk does not have the change',
					);
			},
		);

	await check(
		'what is typed in a window of its own reaches its shell',
		async () => {
			// a shell at its prompt this time: the first tab of the main window,
			// opened now when the checks before left it with none
			if ((await main.getByRole('tab').count()) === 0)
				await main
					.getByRole('button', { name: 'New terminal' })
					.first()
					.click();

			await main.getByRole('tab').first().click();
			await moveTab(main, 'Move to a new window');
			other = await windowOf((name) => name !== 'main');
			watch(other);
			other.setDefaultTimeout(20_000);
			await other.locator('[data-pane]').first().click();
			await other.keyboard.type(`echo typed-${MARK}`);
			await other.keyboard.press('Enter');
			await other.waitForFunction(
				(mark) =>
					Object.values(globalThis.__vektoraTerminals?.() ?? {})
						.join('')
						.split(`typed-${mark}`).length > 2,
				MARK,
			);
			await other
				.getByRole('button', { exact: true, name: 'Close' })
				.click();

			const until = Date.now() + 10_000;

			while (pages().length > 1 && Date.now() < until) await sleep(200);

			if (pages().length !== 1)
				throw new Error(
					`the window is still open: ${await other
						.getByRole('alertdialog')
						.innerText()
						.catch(() => 'it asks nothing')}`,
				);
		},
	);
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
