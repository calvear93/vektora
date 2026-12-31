/*
 * Checks in a real browser, over the preview, of the timeline under the list of files: the
 * versions the app keeps of the file on show and its commits, in order; what each changed,
 * in a tab; the ways back; and its two looks.
 *
 *   bun run dev
 *   PLAYWRIGHT_CORE=<folder> node e2e/timeline-check.mjs [url] [--shots <folder>]
 */
import { checks } from './check.lib.mjs';
import {
	goToSetting,
	leaveSettings,
	showFiles,
	startTerminal,
} from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const line = page.locator('[data-timeline]');
	const entries = line.locator('[data-entry]');
	const diff = page
		.getByRole('group', {
			exact: true,
			name: 'Changes of src/api/routes.ts',
		})
		.first();
	const kinds = () =>
		entries.evaluateAll((all) => all.map(({ dataset }) => dataset.entry));

	await startTerminal(page);
	await showFiles(page);

	await check('folded, it says nothing until a file is on show', async () => {
		const toggle = line.getByRole('button', { name: /^Timeline/u });

		expect(
			(await toggle.getAttribute('aria-expanded')) === 'false',
			'it starts unfolded',
		);
		await toggle.click();
		await line.getByText('Open a file to see').waitFor();
	});

	await check(
		'versions and commits are together, the last first',
		async () => {
			await page
				.getByRole('treeitem', { name: 'src', exact: true })
				.click();
			await page
				.getByRole('treeitem', { name: 'api', exact: true })
				.click();
			await page
				.getByRole('treeitem', { name: 'routes.ts', exact: true })
				.dblclick();
			await entries.first().waitFor();
			await line.getByText('Today', { exact: true }).waitFor();
			await line
				.getByText(/^\+\d+$/u)
				.first()
				.waitFor();

			const told = await kinds();

			expect(told[0] === 'beforeClaude', `the first is ${told[0]}`);
			expect(told.includes('saved'), 'the save is not there');
			expect(told.includes('commit'), 'the commits are not there');
			await shot('detail');
		},
	);

	await check('a press on a version shows what came after it', async () => {
		await line.locator('[data-entry="beforeClaude"]').click();
		await diff.waitFor();
		await diff.getByText(/^Before Claude edited it/u).waitFor();
		await diff
			.locator('.cm-content', { hasText: 'readUser' })
			.first()
			.waitFor();
		expect(
			(await diff
				.getByRole('button', { name: 'Files', exact: true })
				.count()) === 0,
			'it offers other files',
		);
		// the pane of changes is of the same file: the timeline stays
		expect((await entries.count()) > 2, 'the timeline went away');
		await shot('version');
	});

	await check('a press on a commit shows its change', async () => {
		await line.locator('[data-entry="commit"]').first().click();
		await diff
			.getByText(/^Commit/u)
			.first()
			.waitFor();
		expect((await entries.count()) > 2, 'the timeline went away');
		await shot('commit');
	});

	await check('only versions, or only commits', async () => {
		const local = line.getByRole('button', {
			name: 'Only versions of this computer',
		});

		await local.click();
		expect(!(await kinds()).includes('commit'), 'commits are still there');
		await line.getByRole('button', { name: 'Only commits' }).click();
		expect(
			(await kinds()).every((kind) => kind === 'commit'),
			'versions are still there',
		);
		await line.getByRole('button', { name: 'Only commits' }).click();
		expect(new Set(await kinds()).size > 1, 'not all came back');
	});

	await check('the arrows go through the entries', async () => {
		await entries.first().focus();
		await page.keyboard.press('ArrowDown');
		expect(
			await entries
				.nth(1)
				.evaluate((entry) => entry === document.activeElement),
			'the next one is not reached',
		);
	});

	await check('a version is put back from its menu', async () => {
		const before = await entries.count();

		await line
			.locator('[data-entry="saved"]')
			.first()
			.click({ button: 'right' });
		await shot('menu');
		await page
			.getByRole('menuitem', { name: 'Restore this version' })
			.click();
		await page.getByText(/routes\.ts restored/u).waitFor();
		await page.waitForTimeout(400);
		expect((await entries.count()) > before, 'how it was is not told');
	});

	await check('compact, each is one line', async () => {
		const tall = await entries.first().evaluate((one) => one.offsetHeight);

		await page.keyboard.press('Control+,');
		await goToSetting(page, 'history');
		await page
			.getByRole('radiogroup', { name: 'Timeline' })
			.getByRole('radio', { name: 'Compact' })
			.check({ force: true });
		await leaveSettings(page);
		await line.locator('[data-entry="commit"]').first().waitFor();
		await page.waitForTimeout(300);

		const low = await entries.first().evaluate((one) => one.offsetHeight);

		expect(low < tall, `${low} is not less than ${tall}`);
		expect(
			(await line.getByText('Today', { exact: true }).count()) === 0,
			'the days are still there',
		);
		await shot('compact');
	});
});
