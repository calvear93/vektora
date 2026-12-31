#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what the editor of a
 * file says of git: what changed among its lines, how much, the way to each change, what it
 * is compared with, who wrote each line, and the file as it was before a commit.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/file-changes-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { showFiles, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const url = process.env.VEKTORA_URL ?? 'http://localhost:1420';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});
const context = await browser.newContext({
	permissions: ['clipboard-read', 'clipboard-write'],
	viewport: { height: 820, width: 1360 },
});
const page = await context.newPage();
const results = [];
const problems = [];

page.setDefaultTimeout(6000);
page.on('pageerror', (error) => problems.push(error.message));

const shot = async (name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};
const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		results.push({ name, ok: false, error: String(error).slice(0, 500) });
		await shot(`failed-${results.length}`);
	}
};
const tools = page.locator('[data-git-tools]');
const tool = (name) => tools.getByRole('button', { exact: true, name });
const gone = page.locator('.cm-goneLines');
const text = () =>
	page.evaluate(() =>
		[...document.querySelectorAll('.cm-content .cm-line')]
			.map((line) => line.textContent)
			.join('\n'),
	);

try {
	await page.goto(url);
	await startTerminal(page);
	await showFiles(page);
	for (const name of ['src', 'api', 'routes.ts'])
		await page.getByRole('treeitem', { exact: true, name }).click();
	await tools.waitFor();

	await check(
		'the bar says how much it changed, and goes along it',
		async () => {
			const said = await tools
				.getByRole('img')
				.getAttribute('aria-label');

			expect(/\d+ added, \d+ changed, \d+ removed/u.test(said), said);
			await tool('Next change').click();

			const first = await page
				.locator('.cm-activeLineGutter')
				.first()
				.textContent();

			await tool('Next change').click();
			expect(
				(await page
					.locator('.cm-activeLineGutter')
					.first()
					.textContent()) !== first,
				'it stayed in the same change',
			);
			expect(
				(await page.locator('.cm-changeMap > i').count()) > 0,
				'nothing is marked over the scroll bar',
			);
		},
	);

	await check('pointing at a mark says what was there', async () => {
		await page.locator('.cm-changeMark').first().hover();
		await page.locator('.cm-changePeek').waitFor();
		await shot('1-peek');
		await page.mouse.move(700, 600);
		await page.locator('.cm-changePeek').waitFor({ state: 'detached' });
	});

	await check('what changed is shown among the lines', async () => {
		const before = await text();

		await tool('See the changes in the file').click();
		await gone.first().waitFor();
		expect(
			(await gone.first().textContent()).includes('sessions, users'),
			'what went is another thing',
		);
		expect((await text()) === before, 'the text of the file changed');
		await shot('2-inline');

		// chosen and copied, what went is not there
		await page.locator('.cm-content').click();
		await page.keyboard.press('Control+a');
		await page.keyboard.press('Control+c');
		expect(
			!(
				await page.evaluate(() => navigator.clipboard.readText())
			).includes('sessions, users'),
			'what went was copied',
		);
		await page.keyboard.press('Control+Alt+c');
		await gone.first().waitFor({ state: 'detached' });
	});

	await check(
		'it is compared with a commit, and nothing is staged over it',
		async () => {
			await tool('Compare with').click();
			await page
				.getByRole('menuitemcheckbox', { name: 'The last commit' })
				.click();
			await tool('The last commit').waitFor();
			await page.locator('.cm-changeMark').first().click();

			const box = page.locator('.cm-changeBox');

			await box.waitFor();
			expect(
				(await box.getByRole('button', { name: /^Stage/u }).count()) ===
					0,
				'it offers to stage',
			);
			await box
				.getByRole('button', { name: 'Copy what it said' })
				.waitFor();
			await shot('3-against');
			await page.keyboard.press('Escape');
			await box.waitFor({ state: 'detached' });
			await tool('The last commit').click();
			await page
				.getByRole('menuitemcheckbox', { name: 'What is staged' })
				.click();
			await tool('Compare with').waitFor();
		},
	);

	await check('who wrote each line, by commits', async () => {
		await tool('Who wrote each line').click();
		await page.locator('.cm-authorChip').first().waitFor();
		await page.locator('.cm-author-first').nth(1).hover();
		expect(
			(await page.locator('.cm-sameCommit').count()) > 1,
			'the lines of the commit are not lit',
		);

		const card = page.locator('[data-commit-card]');

		await card.waitFor();
		await card.getByText(/insertions/u).waitFor();
		await shot('4-authors');
		await card.getByRole('button', { name: 'The file before it' }).click();
	});

	await check('back from a line, and to now again', async () => {
		const past = page.locator('[data-past-file]');

		await past.waitFor();
		await past.locator('.cm-authorChip').first().waitFor();
		await shot('5-past');
		await past.getByRole('button', { name: 'Back' }).click();
		await past.waitFor({ state: 'detached' });
		await tools.waitFor();
	});

	await check('what is written is of nobody yet', async () => {
		await page.getByRole('button', { exact: true, name: 'Edit' }).click();
		await page.locator('.cm-content .cm-line').first().click();
		await page.keyboard.press('Home');
		await page.keyboard.type('// new\n');
		await page
			.locator('.cm-author-new', { hasText: 'Not in a commit yet' })
			.first()
			.waitFor();
	});

	await check('a line is written in just before what went', async () => {
		await tool('See the changes in the file').click();
		await gone.first().waitFor();

		// the last line before the first block of what went
		const line = page
			.locator('.cm-content > .cm-line:has(+ .cm-goneLines)')
			.first();

		await line.click();
		await page.keyboard.press('Home');
		await page.keyboard.insertText('// here\n// too\n');
		expect(
			(await text()).includes('// here\n// too\n'),
			'what was written is not there',
		);
		await page.keyboard.press('Control+z');
		await tool('See the changes in the file').click();
	});

	await check('the edge of the column is dragged', async () => {
		const column = page.locator('.cm-authorGutter');
		const box = await column.boundingBox();

		await page.mouse.move(box.x + box.width - 2, box.y + 200);
		await page.mouse.down();
		await page.mouse.move(box.x + 120, box.y + 200, { steps: 4 });
		await page.mouse.up();

		const now = await column.boundingBox();

		expect(Math.abs(now.width - 122) < 6, `it is ${now.width} wide`);
		expect(
			!(await page.locator('.cm-authorSubject').first().isVisible()),
			'the subject does not give way',
		);
		await shot('6-narrow');
	});

	await check('in a narrow window nothing is cut', async () => {
		await page.setViewportSize({ height: 700, width: 760 });
		await page.waitForTimeout(300);
		await shot('7-window');
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth <= innerWidth,
			),
			'the window scrolls sideways',
		);
	});

	await check('nothing went wrong on the page', async () => {
		expect(problems.length === 0, problems.join(' | '));
	});
} catch (error) {
	results.push({ name: 'the check itself', ok: false, error: String(error) });
	await shot('failure');
} finally {
	await browser.close();
}

console.log(JSON.stringify(results, null, 2));
if (results.some(({ ok }) => !ok)) process.exit(1);
