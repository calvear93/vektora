/*
 * Checks in a real browser, over the preview, of what is asked of the remote with one
 * press: the button beside the branch, the row of the small panel of branches and the
 * commands; and of the branches that are told apart as sensitive, in their two looks.
 *
 *   bun run dev
 *   PLAYWRIGHT_CORE=<folder> node e2e/git-sync-check.mjs [url] [--shots <folder>]
 */
import { checks } from './check.lib.mjs';
import { goToSetting, leaveSettings, startTerminal } from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const status = page.locator('[data-status-bar]');
	const branch = status.getByRole('button', { name: /^Branch: /u });
	const sync = page.locator('[data-git-sync]');
	const list = page.getByRole('dialog', { name: 'Branches' });
	const remote = list.getByRole('group', { name: 'Remote' });
	const git = page.getByRole('region', { exact: true, name: 'Git' });
	const ask = page.getByRole('alertdialog');
	const settings = page.getByRole('dialog', { name: 'Settings' });
	const run = async (name) => {
		await page.keyboard.press('Control+Shift+P');
		await page.keyboard.type(name);
		await page.waitForTimeout(250);
		await page.keyboard.press('Enter');
	};
	const toast = (text) =>
		page.getByText(text, { exact: true }).first().waitFor();

	await startTerminal(page);
	await branch.waitFor();

	await check('a sensitive branch is told in words and colour', async () => {
		expect(
			(await branch.getAttribute('data-sensitive')) === 'text',
			'main is not marked',
		);
		expect(
			/sensitive branch/iu.test(await branch.getAttribute('aria-label')),
			'who listens is not told',
		);
		await shot('bar');
	});

	await check('the small panel has the remote at hand', async () => {
		await branch.click();
		await remote.waitFor();

		const names = await remote
			.getByRole('button')
			.evaluateAll((all) => all.map(({ dataset }) => dataset.action));

		expect(names.join() === 'sync,fetch,fetchAll,pull,push', names.join());
		await list.getByText('sensitive', { exact: true }).waitFor();
		await shot('branches');
		await remote
			.getByRole('button', { exact: true, name: 'Fetch' })
			.click();
		await toast('Up to date with the remote');
		await list.waitFor({ state: 'detached' });
	});

	await check('from every remote, too', async () => {
		await branch.click();
		await remote.locator('[data-action="fetchAll"]').click();
		await toast('Up to date with all the remotes');
	});

	await check('to sync says what it does the first time', async () => {
		expect(/↑1/u.test(await sync.innerText()), await sync.innerText());
		await sync.click();
		await ask.getByText('Sync main').waitFor();
		await shot('ask');
		await page.keyboard.press('Escape');
		await ask.waitFor({ state: 'detached' });
		expect(/↑1/u.test(await sync.innerText()), 'it was sent with no yes');
		await sync.click();
		await ask
			.getByRole('button', { name: 'Sync, and do not ask again' })
			.click();
		await page.waitForFunction(
			() =>
				!document
					.querySelector('[data-git-sync]')
					.textContent.includes('↑'),
		);
	});

	await check('once told not to, it does not ask', async () => {
		await page.waitForTimeout(300);
		await sync.click();
		await page.waitForTimeout(500);
		expect((await ask.count()) === 0, 'it asked again');
	});

	await check('the same are commands', async () => {
		for (const [name, said] of [
			['Git: fetch from all remotes', 'Up to date with all the remotes'],
			['Git: fetch', 'Up to date with the remote'],
		]) {
			await run(name);
			await toast(said);
		}
		await page.keyboard.press('Control+Shift+P');
		await page.keyboard.type('Git: ');
		for (const name of [/^Git: sync/u, /^Git: pull/u, /^Git: push/u])
			await page.getByRole('option', { name }).first().waitFor();
		await page.keyboard.press('Escape');
	});

	await check('a commit in a sensitive branch says so first', async () => {
		await page.keyboard.press('Control+Shift+G');
		await git.getByText('You are on main, a sensitive branch.').waitFor();
		// it tells, and does not stand in the way
		await git.getByRole('button', { name: 'Create a branch' }).waitFor();
		await shot('commit');
	});

	await check('the compact look has the same, in less room', async () => {
		await page.keyboard.press('Control+,');
		await goToSetting(settings, 'git/branches');
		await settings
			.getByRole('radio', { name: 'Compact' })
			.check({ force: true });
		await shot('settings');
		await leaveSettings(page);
		expect(
			(await branch.getAttribute('data-sensitive')) === 'compact',
			'the bar is as it was',
		);
		await git.getByRole('button', { name: 'Commit to main' }).waitFor();
		await branch.click();
		await page
			.locator('[data-compact]')
			.locator('[data-action="sync"]')
			.waitFor();
		await shot('compact');
		await page.keyboard.press('Escape');
	});

	await check('with no branch in the list, none is told apart', async () => {
		await page.keyboard.press('Control+,');
		await goToSetting(settings, 'git/branches');
		for (;;) {
			const remove = settings.getByRole('button', {
				name: /^(?:Delete|Remove) (?:main|master|develop|release)/u,
			});

			if ((await remove.count()) === 0) break;
			await remove.first().click();
			await page.waitForTimeout(100);
		}
		await shot('none');
		await leaveSettings(page);
		expect(
			(await branch.getAttribute('data-sensitive')) === null,
			'main is still marked',
		);
		expect(
			(await git.getByText('Sensitive branch').count()) === 0,
			'the commit still says so',
		);
	});
});
