#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the files that are
 * listed under another as the `.vscode/settings.json` of the project says: out of the
 * list until their file is opened, with the arrow of the file or with the keyboard, and
 * what the project leaves out. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/nesting-check.mjs [--shots <dir>]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { goToSetting, leaveSettings, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const url = process.env.VEKTORA_URL ?? 'http://localhost:1420';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];
const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 5).join(' / '),
			name,
			ok: false,
		});
	}
};
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

try {
	const page = await browser.newPage({
		viewport: { height: 780, width: 1240 },
	});

	page.on('pageerror', (error) => problems.push(String(error)));
	await page.goto(url);
	await startTerminal(page);

	const item = (name) => page.getByRole('treeitem', { exact: true, name });

	await page.keyboard.press('Control+Shift+E');
	await item('package.json').waitFor();

	await check(
		'a file that goes with another is under it, out of the list',
		async () => {
			expect((await item('bun.lock').count()) === 0, 'it is listed');
			expect(
				(await item('package.json').getAttribute('aria-expanded')) ===
					'false',
				'its file does not say it holds something',
			);
			// what the project leaves out is not listed either
			expect(
				(await item('debug.log').count()) === 0,
				'the log is listed',
			);
		},
	);

	await check(
		'the arrow of its file shows it, and the file still opens',
		async () => {
			await item('package.json').locator('[data-nest]').click();
			await item('bun.lock').waitFor();
			expect(
				(await item('bun.lock').getAttribute('aria-level')) === '2',
				'it is not set in under its file',
			);
			expect(
				(await page
					.getByRole('tab', { name: /package\.json/u })
					.count()) === 0,
				'the arrow opened the file',
			);
			await item('package.json').locator('[data-nest]').click();
			await item('bun.lock').waitFor({ state: 'detached' });
		},
	);

	await check(
		'the keyboard opens and closes it, as it does a folder',
		async () => {
			await item('src').click();
			await item('api').click();
			await item('health.ts').focus();
			await page.keyboard.press('ArrowRight');
			await item('health.spec.ts').waitFor();
			await page.keyboard.press('ArrowRight');
			expect(
				(await page.evaluate(() =>
					document.activeElement?.getAttribute('aria-label'),
				)) === 'health.spec.ts',
				'the keyboard did not go into it',
			);
			if (shots)
				await page.screenshot({ path: join(shots, 'nesting.png') });
			await page.keyboard.press('ArrowLeft');
			await page.keyboard.press('ArrowLeft');
			await item('health.spec.ts').waitFor({ state: 'detached' });
		},
	);

	await check('told never to, every file is in the list', async () => {
		await page.evaluate(() =>
			globalThis.__vektoraSetConfig?.((config) => ({
				...config,
				editor: { ...config.editor, nesting: 'off' },
			})),
		);

		if ((await item('bun.lock').count()) === 0) {
			// through the settings, where there is no shortcut to them
			await page.keyboard.press('Control+,');

			const settings = page.getByRole('dialog', { name: 'Settings' });

			await goToSetting(settings, 'files');
			await settings.getByRole('radio', { name: 'Never' }).click();
			await leaveSettings(page);
		}

		await item('bun.lock').waitFor();
		await item('health.spec.ts').waitFor();
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
