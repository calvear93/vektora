#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what is asked before a
 * window closes: every tab it has, the ones with something to lose first and with what it
 * is; going to one of them closes nothing and gives it the keyboard; and the question of a
 * single tab is only about that one. The core is imitated.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/close-list-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { checks } from './check.lib.mjs';
import { showFiles, startTerminal } from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const dialog = page.getByRole('alertdialog');
	const rows = dialog.locator('[data-closing-tab]');
	const tabs = page.locator('[role="tablist"] [data-tab-id]');
	const closeWindow = async () => {
		await page.getByRole('button', { exact: true, name: 'Close' }).click();
		await dialog.waitFor();
		// its way in is over
		await page.waitForTimeout(400);
	};
	const isClosed = () =>
		page.evaluate(() => globalThis.__vektoraClosed === true);
	const run = async (words) => {
		await page.keyboard.type(words);
		await page.keyboard.press('Enter');
	};
	let busy = '';

	await startTerminal(page);
	for (let count = 1; count < 9; count += 1) {
		await page.keyboard.press('Control+Shift+T');
		await page.getByRole('tab').nth(count).waitFor();
	}
	await page.waitForTimeout(500);

	await check('with nothing to lose, each tab is told', async () => {
		await closeWindow();
		expect((await rows.count()) === 9, `${await rows.count()} rows`);
		await dialog.getByText('9 tabs are open.').waitFor();
		await shot('01-many');
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'hidden' });
		expect(!(await isClosed()), 'cancelling closed the window');
	});

	await check('what is lost comes first, and says what it is', async () => {
		await page.getByRole('tab').nth(4).click();
		await page.waitForTimeout(400);
		busy = await tabs.nth(4).getAttribute('data-tab-id');
		await run('work');
		await page.getByRole('tab').first().click();
		await showFiles(page);
		const file = (name) =>
			page.getByRole('tree').getByRole('treeitem', { exact: true, name });

		await file('src').click();
		await file('api').waitFor();
		if (!(await file('users.ts').isVisible())) await file('api').click();
		await file('users.ts').waitFor();
		// the rows are in their place: another one would take the press
		await page.waitForTimeout(400);
		await file('users.ts').dblclick();
		await page.getByRole('button', { exact: true, name: 'Edit' }).click();
		await page.locator('[data-code-viewer] .cm-content').click();
		await page.keyboard.type('// draft ');
		await page.getByRole('tab').first().click();
		await closeWindow();
		expect(
			/users\.ts[\s\S]*Not saved/u.test(await rows.first().innerText()),
			`the first is ${await rows.first().innerText()}`,
		);
		expect(
			(await rows.nth(1).getAttribute('data-closing-tab')) === busy &&
				/Running: /u.test(await rows.nth(1).innerText()),
			`the second is ${await rows.nth(1).innerText()}`,
		);
		await shot('02-lost-first');
	});

	await check(
		'going to one closes nothing, and it has the keyboard',
		async () => {
			await rows.nth(1).getByRole('button').click();
			await dialog.waitFor({ state: 'hidden' });
			await page
				.locator(`[data-tab-id="${busy}"] [aria-selected="true"]`)
				.waitFor();
			await page.waitForTimeout(400);
			expect(!(await isClosed()), 'the window closed');
			expect(
				await page.evaluate(
					(id) =>
						document
							.querySelector(`[data-pane-frame="${id}"]`)
							?.contains(document.activeElement),
					busy,
				),
				'the terminal has not the keyboard',
			);
		},
	);

	await check('the question of a tab is only about it', async () => {
		await page.keyboard.press('Control+Shift+W');
		await dialog.waitFor();
		await page.waitForTimeout(400);
		expect((await rows.count()) === 1, 'it tells of other tabs');
		await shot('03-one');

		const before = await tabs.count();

		await dialog.getByRole('button', { name: /^Close the/u }).click();
		await page.waitForFunction(
			(count) =>
				document.querySelectorAll(
					'[role="tablist"] [data-tab-id]:not([inert] *)',
				).length ===
				count - 1,
			before,
		);
	});

	await check('closed without saving, the window closes', async () => {
		await closeWindow();
		await dialog
			.getByRole('button', { name: 'Close without saving' })
			.click();
		await page.waitForFunction(() => globalThis.__vektoraClosed === true);
	});
});
