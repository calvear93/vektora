#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), where conflicts are
 * settled: both sides across from the result, each way of settling one, what is undone
 * and what is kept as a draft, what an AI tool is asked, and the file one side deleted. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/merge-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applySettings } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const url = process.env.VEKTORA_URL ?? 'http://localhost:1420/?tabs=side';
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
			error: String(error).split('\n').slice(0, 14).join(' / '),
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
		viewport: { height: 800, width: 1720 },
	});
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const quick = async (text) => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
		await page.keyboard.press('Enter');
	};
	const git = page.getByRole('region', { name: 'Git' });
	const ask = page.getByRole('alertdialog');
	const list = page.getByRole('dialog', { name: 'Branches' });
	const item = (name) => page.getByRole('menuitem', { exact: true, name });
	const branch = (name) =>
		git.getByRole('button', { exact: true, name: `Branch: ${name}` });
	const viewer = page.locator('[data-merge-viewer]');
	const result = page.getByRole('textbox', { name: 'Result' });
	const side = (name) => viewer.getByRole('textbox', { exact: true, name });
	const apply = page.getByRole('button', { exact: true, name: 'Apply' });
	const button = (name) => viewer.getByRole('button', { exact: true, name });
	const text = async () =>
		(await result.innerText()).replaceAll('\u200B', '');
	const line = (editor, wanted) =>
		editor.locator('.cm-line').filter({ hasText: wanted }).first();
	const topOf = async (locator) => (await locator.boundingBox()).y;
	const left = (said) => page.getByText(said, { exact: true });
	/** Joins a branch, or puts the current one after it: both stop at a conflict. */
	const stopAt = async (action, confirm) => {
		await branch('main').click();
		await list
			.getByRole('button', { name: 'Actions of feature/users' })
			// with the key: what the app says meanwhile may be over it
			.press('Enter');
		await page.getByRole('menuitem', { name: action }).click();
		await ask.getByRole('button', { name: confirm }).click();
		await git.getByRole('region', { name: 'Conflicts' }).waitFor();
	};

	page.setDefaultTimeout(6000);
	page.on('pageerror', ({ message }) => problems.push(`page: ${message}`));
	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	await page.goto(url, { waitUntil: 'load' });
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await page.getByRole('tab').first().waitFor();
	await page.keyboard.press('Control+Shift+G');

	await check(
		'a conflict opens with both sides beside the result',
		async () => {
			await stopAt('Merge into main', 'Merge');
			await git
				.getByRole('button', { name: 'Settle the conflict' })
				.first()
				.click();
			await viewer.waitFor();
			await left('2 left').waitFor();
			await page.waitForTimeout(300);

			for (const name of ['main', 'feature/users'])
				expect(
					Math.abs(
						(await topOf(line(side(name), 'countUsers'))) -
							(await topOf(line(result, 'countUsers'))),
					) < 1,
					`${name} is not across from the result`,
				);
			expect(
				(await text()).includes('import { cache }') &&
					(await text()).includes('from users where active'),
				'what only one side changed is not in the result',
			);
			expect(
				await apply.isDisabled(),
				'it can be applied with conflicts',
			);
			await shot('01-merge');
		},
	);

	await check('a side is taken, undone, and opened again', async () => {
		await button('main').first().click();
		await left('1 left').waitFor();
		expect((await text()).includes('name, mail'), 'our side was not taken');
		await page.getByRole('button', { exact: true, name: 'Undo' }).click();
		await left('2 left').waitFor();
		expect(!(await text()).includes('name, mail'), 'it was not undone');
		await page.getByRole('button', { exact: true, name: 'Redo' }).click();
		await left('1 left').waitFor();
		await button('Open again').click();
		await left('2 left').waitFor();
	});

	await check('both sides are taken, and the result is edited', async () => {
		await button('Both').first().click();
		await item('First main, then feature/users').click();
		await left('1 left').waitFor();
		await shot('02-both');

		const now = await text();

		expect(
			now.indexOf('name, mail') < now.indexOf('users where active`') &&
				now.includes('name, mail'),
			'both are not there, in their order',
		);
		// what is typed over a conflict settles it
		await line(result, 'const PAGE').click();
		await page.keyboard.press('End');
		await page.keyboard.type(' // a page');
		await left('All settled').waitFor();
		await viewer.getByText('edited by hand').waitFor();
	});

	await check('the draft outlives its tab', async () => {
		await page.waitForTimeout(600);
		await page
			.getByRole('tab', { name: /Merge/u })
			.click({ button: 'middle' });
		await viewer.waitFor({ state: 'detached' });
		await git
			.getByRole('region', { name: 'Conflicts' })
			.getByRole('button', { name: /users\.ts/u })
			.first()
			.click();
		await left('All settled').waitFor();
		expect((await text()).includes('// a page'), 'the draft is gone');
	});

	await check('it is applied, and nothing is in conflict', async () => {
		await apply.click();
		await page
			.getByRole('heading', { name: 'Nothing is in conflict' })
			.waitFor();
		await git
			.getByRole('region', { name: 'Conflicts' })
			.waitFor({ state: 'detached' });
		expect(
			!(await git.getByRole('button', { name: 'Continue' }).isDisabled()),
			'it cannot go on',
		);
		await git.getByRole('button', { name: 'Continue' }).click();
		await git.getByText('Merge in progress').waitFor({ state: 'hidden' });
	});

	await check('an AI tool is asked only when it was turned on', async () => {
		await stopAt('Merge into main', 'Merge');
		await git
			.getByRole('button', { name: 'Settle the conflict' })
			.first()
			.click();
		await left('2 left').waitFor();
		expect(
			(await button('Ask Claude for a proposal').count()) === 0,
			'it is offered without being turned on',
		);
		await quick('Propose how to settle conflicts');
		await page
			.getByRole('switch', { name: 'Propose how to settle conflicts' })
			.check({ force: true });
		await applySettings(page);
		await page.keyboard.press('Escape');
		await button('Ask Claude for a proposal').first().click();

		const asked = page.getByRole('dialog', {
			name: 'What is sent to Claude?',
		});

		await asked.getByText('name, mail').waitFor();
		await shot('03-ask');
		await asked.getByRole('button', { name: 'Send and ask' }).click();

		const answer = page.getByRole('dialog', {
			name: 'What Claude proposes',
		});

		await answer.getByText('what the other side wanted').waitFor();
		expect(
			!(await text()).includes('what the other side wanted'),
			'it was used before it was accepted',
		);
		await answer.getByRole('button', { name: 'Use this proposal' }).click();
		await left('1 left').waitFor();
		expect(
			(await text()).includes('what the other side wanted'),
			'it was not used',
		);
	});

	await check('with little room, each side is in its conflict', async () => {
		await page.setViewportSize({ height: 800, width: 1100 });
		await side('main').waitFor({ state: 'detached' });
		// what was done with room can be undone without it, and back
		const before = await text();

		await result.focus();
		await page.keyboard.press('Control+z');
		await page.waitForTimeout(150);
		expect((await text()) !== before, 'nothing can be undone any more');
		await page.keyboard.press('Control+y');
		await page.waitForTimeout(150);
		expect((await text()) === before, 'it was not done again');
		await viewer.getByText('const PAGE = 50;').waitFor();
		await viewer.getByText('export const PAGE = 20;').waitFor();
		await shot('04-narrow');
		await viewer
			.getByRole('button', { name: 'feature/users' })
			.last()
			.click();
		await left('All settled').waitFor();
		await page.setViewportSize({ height: 800, width: 1720 });
		await git.getByRole('button', { name: 'Abort' }).click();
		await ask.getByRole('button', { name: 'Abort' }).click();
		await git.getByText('Merge in progress').waitFor({ state: 'hidden' });
	});

	await check('a file one side deleted is kept or not', async () => {
		await stopAt(/^Rebase /u, 'Rebase');
		await git
			.getByRole('button', { name: 'Settle the conflict' })
			.first()
			.click();
		await page
			.getByRole('heading', {
				name: /deleted this file and .* changed it/u,
			})
			.waitFor();
		await shot('05-deleted');
		await page.getByRole('button', { name: 'Delete the file' }).click();
		await page
			.getByRole('heading', { name: 'Nothing is in conflict' })
			.waitFor();
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
