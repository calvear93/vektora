/*
 * Checks in a real browser, over the preview, of the versions the app keeps of the files
 * by itself, and of what was asked to the agents: found, used again and pinned.
 *
 *   bun run dev
 *   PLAYWRIGHT_CORE=<folder> node e2e/histories-check.mjs [url] [--shots <folder>]
 */
import { checks } from './check.lib.mjs';
import { showFiles, startAgent, startTerminal } from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const board = page.getByRole('dialog');
	const run = async (name) => {
		await page.keyboard.press('Control+Shift+P');
		await page.keyboard.type(name);
		await page.waitForTimeout(250);
		await page.keyboard.press('Enter');
	};
	const screens = () =>
		page.evaluate(() =>
			Object.values(globalThis.__vektoraTerminals()).join('\n'),
		);

	await startTerminal(page);
	await showFiles(page);

	await check(
		'the files with versions are listed, those gone too',
		async () => {
			await run('Local history');
			await board.getByRole('button', { name: /routes\.ts/u }).waitFor();
			await board.getByText('Deleted', { exact: true }).waitFor();
			await shot('files');
		},
	);

	await check(
		'a version is compared with the file and the one before',
		async () => {
			await board.getByRole('button', { name: /routes\.ts/u }).click();
			await board.locator('.cm-content').first().waitFor();
			await board.getByText('Before Claude edited it').waitFor();
			await shot('version');
			await board
				.getByRole('radio', { name: 'With the one before' })
				.check({ force: true });
			await board
				.locator('.cm-content', { hasText: 'readUser' })
				.first()
				.waitFor();
		},
	);

	await check('the arrows go through the versions', async () => {
		await board.getByText('Before Claude edited it').click();
		await page.keyboard.press('ArrowDown');
		expect(
			await board.locator('[aria-current]', { hasText: 'Saved' }).count(),
			'the next one was not chosen',
		);
	});

	await check('a version is put back, and how it was is kept', async () => {
		await board
			.getByRole('radio', { name: 'With the current file' })
			.check({ force: true });
		await board
			.getByRole('button', { name: 'Restore this version' })
			.click();
		await page.getByText(/routes\.ts restored/u).waitFor();
		await board.getByText('No differences').waitFor();
		await board.getByText('As it was before saving').waitFor();
		await shot('restored');
		await page.keyboard.press('Escape');
		await board.waitFor({ state: 'detached' });
	});

	await check('the menu of a file opens its versions', async () => {
		await page
			.getByRole('treeitem', { name: /package\.json/u })
			.click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Local history' }).click();
		await board.getByText('No versions of this file yet').waitFor();
		await shot('none');
		await page.keyboard.press('Escape');
		await board.waitFor({ state: 'detached' });
	});

	await check('what was asked is found with its shortcut', async () => {
		await page.keyboard.press('Control+Shift+R');
		await board.getByText('add a route to read one user').first().waitFor();
		await page.keyboard.type('HEALTH slow');
		await board
			.getByText(/give it a limit of two seconds/u)
			.last()
			.waitFor();
		expect(
			(await board.locator('[data-board-item]').count()) === 1,
			'it lists others',
		);
		await shot('prompts');
		await page.keyboard.press('Escape');
		await board.waitFor({ state: 'detached' });
	});

	await check('it is left written for the agent, not sent', async () => {
		await startAgent(page);
		await page.keyboard.press('Control+Shift+R');
		await page.keyboard.type('add a route');
		await page.waitForTimeout(200);
		await page.keyboard.press('Enter');
		await board.waitFor({ state: 'detached' });
		await page.waitForTimeout(400);

		const text = await screens();

		expect(
			text.includes('add a route to read one user'),
			'it is not there',
		);
		expect(!text.includes('you typed: add a route'), 'it was sent');
	});

	await check('the last one is pinned over the terminal', async () => {
		await page.keyboard.press('Enter');
		await page
			.locator('[data-agent-bar]')
			.getByRole('button', { name: /more/iu })
			.click();
		await page
			.getByRole('menuitemcheckbox', { name: 'Pin the last message on top' })
			.click();

		const strip = page.locator('[data-pinned-prompt]');

		await strip.getByText('add a route to read one user').waitFor();
		await shot('pinned');
		await strip.getByRole('button', { name: /add a route/u }).click();
		await shot('pinned-whole');
		await strip.getByRole('button', { name: 'Go to that point' }).click();
		await strip.getByRole('button', { name: 'Unpin the message' }).click();
		await strip.waitFor({ state: 'detached' });
	});
});
