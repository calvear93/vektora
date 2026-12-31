#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the accounts of
 * Claude: one is added, chosen for a tab, told by its mark, inherited by what is opened
 * beside, and taken off the list without a tab going to the main one in silence.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/accounts-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { checks } from './check.lib.mjs';
import { goToSetting, leaveSettings, startTerminal } from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const settings = page.getByRole('dialog', { name: 'Settings' });
	const newTab = page.getByRole('button', { name: /^New tab/u }).first();
	const marks = page.locator('[data-tab-id] [data-account]');
	const openAccounts = async () => {
		await page.keyboard.press('Control+Shift+K');
		await page
			.getByRole('combobox', { name: 'Search' })
			.fill('Settings: Claude');
		await page.locator('[role="option"]').first().waitFor();
		await page.keyboard.press('Enter');
		await goToSetting(page, 'claude/accounts');
	};
	const leave = async () => {
		await leaveSettings(page);
	};

	await startTerminal(page);

	await check('with only the main one nothing is offered', async () => {
		await newTab.click({ button: 'right' });
		await page.getByRole('menu').first().waitFor();
		expect(
			(await page.getByRole('menuitem', { name: /with…/u }).count()) ===
				0,
			'the menu offers accounts',
		);
		await page.keyboard.press('Escape');
	});
	await check('one is added, in a folder of its own', async () => {
		await openAccounts();
		await settings
			.locator('[data-account-row="main"]')
			.getByText('Signed in')
			.waitFor();
		await settings.getByRole('button', { name: 'Add an account' }).click();

		const form = page.getByRole('dialog', { name: 'Add an account' });

		await form.getByLabel('Name').fill('Work');
		expect(
			(await form.getByLabel('Folder').inputValue()) ===
				'~/.claude-work',
			await form.getByLabel('Folder').inputValue(),
		);
		// in the folder of the main one it would be the same one
		await form.getByLabel('Folder').fill('~/.claude');
		await form.getByRole('button', { exact: true, name: 'Add' }).click();
		await form.getByText('Another account uses this folder').waitFor();
		await form.getByLabel('Folder').fill('');
		await shot('dialog');
		await form.getByRole('button', { exact: true, name: 'Add' }).click();
		await form.waitFor({ state: 'detached' });
		await settings.getByText('Nobody is signed in').waitFor();
		await shot('accounts');
		await leave();
	});
	await check('a terminal is opened with it, and tells it', async () => {
		await newTab.click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Terminal with…' }).hover();
		await page.getByRole('menuitem', { name: 'Work' }).waitFor();
		await shot('menu');
		await page.getByRole('menuitem', { name: 'Work' }).click();
		await marks.first().waitFor();
		expect((await marks.count()) === 1, 'the other tab is marked too');
		await shot('tab');
	});
	await check('what is beside it has the same one', async () => {
		await page.locator('[data-pane]:visible').first().click();
		await page.keyboard.press('Control+Shift+D');
		await page.waitForTimeout(300);

		const panes = await page.evaluate(
			() => globalThis.__vektoraSpawned?.slice(-2) ?? [],
		);

		expect(
			panes.length === 2 && panes.every((id) => id === panes[0] && id),
			JSON.stringify(panes),
		);
	});
	await check('off the list, its tab says so', async () => {
		await openAccounts();
		await settings
			.getByRole('button', { exact: true, name: 'Remove' })
			.click();
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: 'Remove' })
			.click();
		await settings
			.locator('[data-account-row]')
			.nth(1)
			.waitFor({ state: 'detached' });
		await page.getByRole('alertdialog').waitFor({ state: 'detached' });
		await leave();
		await page.locator('[data-tab-id] [data-account][data-gone]').waitFor();
	});
});
