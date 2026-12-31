#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that the editor
 * marks beside its lines what changed since the file was staged, that a press on a mark
 * opens the change right there with what it said before, and that it can be put back.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/change-gutter-check.mjs [--shots <dir>]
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
const page = await browser.newPage({
	viewport: { height: 820, width: 1280 },
});
const results = [];
const problems = [];
let failure;

page.setDefaultTimeout(8000);
page.on('pageerror', (error) => problems.push(error.message));

const shot = async (name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};
const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		results.push({ name, ok: false, error: String(error) });
		failure ??= error;
	}
};
/** The kinds of the marks beside the lines, from the first line down. */
const marks = () =>
	page.evaluate(() =>
		[...document.querySelectorAll('.cm-changeGutter .cm-changeMark')].map(
			(mark) => /cm-changeMark-(\w+)/u.exec(mark.className)?.[1],
		),
	);
const box = page.locator('.cm-changeBox');

try {
	await page.goto(url);
	await startTerminal(page);
	await showFiles(page);

	for (const name of ['src', 'api', 'routes.ts'])
		await page.getByRole('treeitem', { exact: true, name }).click();

	await check('the lines that changed are marked beside them', async () => {
		await page.locator('.cm-changeGutter .cm-changeMark').first().waitFor();
		expect(
			(await marks()).join() === 'changed,changed,changed,changed',
			`the marks are ${JSON.stringify(await marks())}`,
		);
		await shot('1-marks');
	});

	await check(
		'a press on a mark opens the change under its lines',
		async () => {
			await page
				.locator('.cm-changeGutter .cm-changeMark')
				.first()
				.click();
			await box.waitFor();

			const lines = await box.locator('pre > span').allInnerTexts();

			expect(
				lines.length === 3 &&
					lines[0].includes('sessions, users') &&
					lines[2].includes('users.ts'),
				`it says ${JSON.stringify(lines)}`,
			);
			expect(
				(await box.locator('.cm-changeBox-head > span').innerText()) ===
					'Changed lines · 1 of 2',
				'its title is another',
			);
			await shot('2-open');
		},
	);

	await check('its arrows go to the next change, and it closes', async () => {
		await box.getByRole('button', { name: 'Next change' }).click();
		await page
			.locator('.cm-changeBox-head > span', { hasText: '2 of 2' })
			.waitFor();
		await box.getByRole('button', { name: 'Close' }).click();
		await box.waitFor({ state: 'detached' });
	});

	await check('a change is put back while the file is edited', async () => {
		await page.getByRole('button', { exact: true, name: 'Edit' }).click();
		await page.locator('.cm-changeGutter .cm-changeMark').first().click();
		await box.getByRole('button', { name: 'Put back as it was' }).click();
		await box.waitFor({ state: 'detached' });
		// the first change is gone: the two lines of the other one are left
		expect(
			(await marks()).join() === 'changed,changed',
			`the marks are ${JSON.stringify(await marks())}`,
		);
		expect(
			(await page.locator('.cm-content').innerText()).includes(
				'./handlers.ts',
			),
			'the line is not as it was',
		);
		await shot('3-put-back');
	});

	await check(
		'a change is staged from its box, and is marked no more',
		async () => {
			await page
				.locator('.cm-changeGutter .cm-changeMark')
				.first()
				.click();
			await box
				.getByRole('button', { name: 'Stage this change' })
				.click();
			await page.getByText('The change was staged.').waitFor();
			await page
				.locator('.cm-changeGutter .cm-changeMark')
				.first()
				.waitFor({ state: 'detached' });
			expect(
				(await page.locator('.cm-content').innerText()).includes(
					'./handlers.ts',
				),
				'the text of the file changed',
			);
			await shot('4-staged');
		},
	);

	await check('nothing went wrong on the page', async () => {
		expect(problems.length === 0, problems.join(' | '));
	});
} catch (error) {
	failure ??= error;
	results.push({ name: 'the check itself', ok: false, error: String(error) });
	if (shots) await page.screenshot({ path: join(shots, 'failure.png') });
} finally {
	await browser.close();
}

console.log(JSON.stringify(results, null, 2));
if (failure) process.exit(1);
