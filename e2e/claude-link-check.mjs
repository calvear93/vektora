#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what the status bar
 * says of the connection with Claude: nothing while it is off, that it is well, what is
 * wrong and how it is put right from there, a Claude that was updated, and how the shell
 * of the terminal is joined. The core is imitated: no Claude is asked anything.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/claude-link-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { checks } from './check.lib.mjs';
import {
	goToSetting,
	leaveSettings,
	quickOpen,
	startTerminal,
} from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const link = page.locator('[data-claude-link]');
	const panel = page.getByRole('dialog', { name: 'Connection with Claude' });
	const is = (state) =>
		page.locator(`[data-claude-link="${state}"]`).waitFor();
	/** What Claude says from then on of the plugin. */
	const says = async (plugin) => {
		await page.evaluate((told) => {
			globalThis.__vektoraPlugin = told;
		}, plugin);
		if (!(await panel.isVisible())) await link.click();
		await panel.getByRole('button', { name: 'Check again' }).click();
	};

	await startTerminal(page);

	await check('nothing is said while the connection is off', async () => {
		expect((await link.count()) === 0, 'it is there');
	});

	await check('turned on, it says that no plugin was installed', async () => {
		await quickOpen(page, 'Settings: Claude');
		await goToSetting(page, 'claude/integration');
		await page
			.getByRole('dialog', { name: 'Settings' })
			.getByRole('switch', { name: 'Connect Claude to Vektora' })
			.click();
		await leaveSettings(page);
		await is('absent');
		await link.click();
		await panel.getByText('The plugin is not installed').waitFor();
		await shot('01-absent');
		await panel.getByRole('button', { name: 'Install' }).click();
		await is('ready');
		await shot('02-ready');
	});

	await check(
		'while all is well it is there only when asked for',
		async () => {
			await page.keyboard.press('Escape');
			await link.waitFor({ state: 'detached' });
			await quickOpen(page, 'Settings: Panels');
			await goToSetting(page, 'panels/status');
			await page
				.getByRole('radiogroup', { name: 'Connection with Claude' })
				.getByRole('radio', { name: 'Always' })
				.click();
			await leaveSettings(page);
			await link.waitFor();
		},
	);

	await check('one that was turned off is told, and put right', async () => {
		await says({ isEnabled: false });
		await is('broken');
		await panel.getByText('The plugin is off in Claude').waitFor();
		await shot('03-broken');
		await panel.getByRole('button', { name: 'Repair' }).click();
		await is('ready');
		await page
			.getByText('Restart the sessions you already had open')
			.first()
			.waitFor();
	});

	await check('what Claude answers is told as it is', async () => {
		await says({ problem: 'unknown option --json' });
		await is('broken');
		await panel.getByText('unknown option --json').waitFor();
		await shot('04-problem');
		await says({});
		await is('ready');
	});

	await check('a Claude that was updated is told apart', async () => {
		await page.evaluate(() => {
			localStorage.setItem('vektora.claude.proven', '"2.0.0"');
			dispatchEvent(
				new StorageEvent('storage', {
					key: 'vektora.claude.proven',
					newValue: '"2.0.0"',
					storageArea: localStorage,
				}),
			);
		});
		await is('unproven');
		await shot('05-unproven');
	});

	await check('how the shell is joined follows what it sends', async () => {
		const shell = panel.locator('[data-shell-link]');

		expect(
			(await shell.getAttribute('data-shell-link')) !== 'linked',
			'it is joined before it sent anything',
		);
		await page.keyboard.press('Escape');
		await page.locator('.xterm-helper-textarea').first().focus();
		await page.keyboard.type('done 0');
		await page.keyboard.press('Enter');
		await link.click();
		await panel.locator('[data-shell-link="linked"]').waitFor();
		await shot('06-shell');
	});

	await check('a session with no plugin is told once it worked', async () => {
		const say = async (words) => {
			await page.keyboard.press('Escape');
			await page.locator('.xterm-helper-textarea').first().focus();
			await page.keyboard.type(`title ${words}`);
			await page.keyboard.press('Enter');
		};
		const join = panel.locator('[data-claude-join]');

		await say('claude');
		await link.click();
		await panel.locator('[data-claude-join="new"]').waitFor();
		expect(
			(await link.getAttribute('data-claude-silent')) === null,
			'it is told before it did anything',
		);
		await say('⠐ Reading the plan');
		await page.locator('[data-claude-silent]').waitFor();
		await link.click();
		expect(
			/claude --continue/u.test(await join.innerText()),
			'it does not say what to do',
		);
		await shot('07-silent');
		// it ended: there is no session to tell of
		await say('pwsh');
		await page
			.locator('[data-claude-silent]')
			.waitFor({ state: 'detached' });
	});

	await check('it can be hidden, as the others', async () => {
		await page.keyboard.press('Escape');
		await page
			.locator('[data-status-bar]')
			.click({ button: 'right', position: { x: 500, y: 10 } });
		await page
			.getByRole('menuitemcheckbox', { name: 'Connection with Claude' })
			.click();
		await link.waitFor({ state: 'detached' });
	});
});
