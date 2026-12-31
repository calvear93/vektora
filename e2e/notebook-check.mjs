#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), a Jupyter notebook:
 * its cells and what they gave are drawn, and nothing of them runs; a cell is written,
 * put, moved, split, made another kind, formatted and removed; it is undone, and saved
 * only when it is asked for. The files are made up (src/app/ipc/files.demo.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/notebook-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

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
			error: String(error).split('\n').slice(0, 6).join(' / '),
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
		viewport: { height: 1000, width: 1240 },
	});

	page.setDefaultTimeout(8000);
	page.on('pageerror', (error) => problems.push(error.message));
	page.on('console', (message) => {
		if (message.type() === 'error') problems.push(message.text());
	});

	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const search = async (text, option) => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
		await page.getByRole('option', { name: option }).first().click();
	};
	const cell = (number) =>
		page.getByRole('article', {
			name: new RegExp(`^Cell ${number}:`, 'u'),
		});
	const cells = page.locator('[data-cell]');
	const text = (number) => cell(number).locator('.cm-content').innerText();
	const act = async (number, action, inside) => {
		await cell(number).hover();
		await page
			.getByRole('button', { name: `Actions of the cell ${number}` })
			.click();
		// a family of actions is behind its own row
		if (inside)
			await cell(number)
				.getByRole('menuitem', { exact: true, name: inside })
				.click();
		await cell(number)
			.getByRole('menuitem', { exact: true, name: action })
			.click();
	};

	await page.goto(url, { waitUntil: 'networkidle' });
	await page
		.getByRole('button', { name: /^New terminal/u })
		.first()
		.click();

	await check('each cell is drawn as what it is', async () => {
		await search('visits.ipynb', /visits\.ipynb/u);
		await cell(1)
			.getByRole('heading', { name: 'Visits of the week' })
			.waitFor();
		await cell(1).locator('math, .katex').first().waitFor();
		await cell(2).locator('.cm-line span').first().waitFor();
		expect((await cells.count()) === 6, `${await cells.count()} cells`);
		await shot('01-notebook');
	});

	await check('what a cell gave is shown, and none of it runs', async () => {
		await cell(2).getByText('visits.csv', { exact: true }).waitFor();

		const color = await cell(2)
			.locator('pre span')
			.first()
			.evaluate((element) => getComputedStyle(element).color);

		expect(color !== 'rgb(0, 0, 0)', 'the text has no colour');

		const frame = page.frameLocator('[data-html-output]');

		await frame.getByRole('cell', { name: 'Mon' }).waitFor();
		expect(
			(await frame.locator('body').getAttribute('data-ran')) === null,
			'a program of an output ran',
		);
		await page.waitForFunction(
			() =>
				document.querySelector('[data-html-output]').clientHeight > 60,
		);
		expect(
			(await cell(4)
				.getByRole('img', { name: 'Figure' })
				.evaluate((image) => image.naturalWidth)) === 120,
			'the figure is not drawn',
		);
		await cell(5).getByText("'week'").first().waitFor();
	});

	await check('a cell is written, and saved only when asked', async () => {
		await cell(3).locator('.cm-content').click();
		await page.keyboard.press('Control+End');
		await page.keyboard.type('.T');
		await page.getByText('Not saved').waitFor();
		expect((await text(3)) === 'visits.head(2).T', await text(3));
		await page.keyboard.press('Control+s');
		await page.getByText('Not saved').waitFor({ state: 'hidden' });
	});

	await check('its keys put a cell, write a text and read it', async () => {
		await page.keyboard.press('Escape');
		await page.keyboard.press('b');
		await page.waitForFunction(
			() => document.querySelectorAll('[data-cell]').length === 7,
		);
		await page.keyboard.press('m');
		await page.keyboard.press('Enter');
		await page.keyboard.type('A **new** text');
		await page.keyboard.press('Control+Enter');
		await cell(4).locator('strong', { hasText: 'new' }).waitFor();
		await shot('02-text');
	});

	await check('a cell is moved, split and made another kind', async () => {
		await cell(4).getByRole('button', { name: 'Move up' }).click();
		await cell(3).locator('strong', { hasText: 'new' }).waitFor();
		await cell(2).locator('.cm-line').first().click();
		await page.keyboard.press('End');
		await act(2, 'Split at the cursor');
		expect(
			(await text(2)) === 'import pandas as pd',
			`the first half is ${await text(2)}`,
		);
		expect(
			(await cell(3).getByText('6 rows').count()) === 1,
			'what it gave is not with the last half',
		);
		await act(2, 'As it is', 'Cell type');
		await page.getByRole('article', { name: 'Cell 2: As it is' }).waitFor();
	});

	await check('a cell is formatted by its own language', async () => {
		await cell(8).locator('.cm-content').click();
		await page.keyboard.press('Shift+Alt+F');
		await page.waitForFunction(() =>
			[...document.querySelectorAll('.cm-content')].some((element) =>
				element.innerText.includes('[20, 34].reduce((a, b) => a + b)'),
			),
		);
		expect((await text(8)).startsWith('%%js\n'), await text(8));
	});

	await check('everything is undone, one change after another', async () => {
		const undo = page.getByRole('button', { exact: true, name: 'Undo' });

		for (let step = 0; step < 30 && (await undo.isEnabled()); step += 1)
			await undo.click();

		expect((await cells.count()) === 6, `${await cells.count()} cells`);
		expect((await text(3)) === 'visits.head(2)', await text(3));
		await page.getByRole('button', { exact: true, name: 'Redo' }).click();
		expect((await text(3)) === 'visits.head(2).T', await text(3));
		await page.getByText('Not saved').waitFor({ state: 'hidden' });
	});

	await check('the outputs are cleared, and a cell removed', async () => {
		await page.getByRole('button', { name: 'Clear the outputs' }).click();
		expect(
			(await page.getByRole('img', { name: 'Figure' }).count()) === 0,
			'a figure is still there',
		);
		await act(6, 'Delete the cell');
		await page.waitForFunction(
			() => document.querySelectorAll('[data-cell]').length === 5,
		);
	});

	await check('a cell runs once the notebook is trusted', async () => {
		await search('New notebook', /New notebook of Python/u);
		await page.locator('[data-cell]').first().waitFor();
		await cell(1).locator('.cm-content').click();
		await page.keyboard.type("x = 41\nprint('hi')\nx");
		await page.keyboard.press('Shift+Enter');

		// what is written here is of the person: it asks nothing
		await cell(1).getByText('hi', { exact: true }).waitFor();
		await cell(1)
			.getByLabel('Output of the cell 1')
			.getByText('41', { exact: true })
			.waitFor();
		await cell(1).getByText('[1]').waitFor({ state: 'attached' });
		expect((await cells.count()) === 2, 'there is no cell to go on with');
		await page.keyboard.press('Enter');
		await page.keyboard.type('x');
		await page.keyboard.press('Control+Enter');
		await cell(2).getByLabel('Output of the cell 2').waitFor();
		expect(
			(await cell(2).getByLabel('Output of the cell 2').innerText()) ===
				'41',
			'the second cell does not know what the first left',
		);
		await shot('04-run');
	});

	await check(
		'a cell with no end is stopped, and then by force',
		async () => {
			await cell(2).locator('.cm-content').click();
			await page.keyboard.press('Control+a');
			await page.keyboard.type('while True: pass');
			await page.keyboard.press('Control+Enter');
			await cell(2).getByText('working').waitFor();
			await shot('05-running');
			await page
				.getByRole('button', { exact: true, name: 'Stop' })
				.first()
				.click();
			await cell(2).getByText('KeyboardInterrupt').waitFor();
			await page.getByRole('button', { name: 'Run all' }).waitFor();
		},
	);

	await check('closing it while a cell runs asks first', async () => {
		// saved, there is nothing else to ask for
		await page.getByRole('button', { exact: true, name: 'Save' }).click();
		await page
			.getByRole('dialog')
			.getByRole('button', { exact: true, name: 'Save' })
			.click();
		await page
			.getByText('Draft', { exact: true })
			.waitFor({ state: 'hidden' });
		await cell(2).locator('.cm-content').click();
		// it is still trusted, with a file of its own
		await page.keyboard.press('Control+Enter');
		await cell(2).getByText('working').waitFor();
		await page.keyboard.press('Control+Shift+W');

		const question = page.locator('dialog[open]');

		await question.getByText('It ends what is running').waitFor();
		await shot('06-close');
		await question.getByRole('button', { name: 'Cancel' }).click();
		await question.waitFor({ state: 'hidden' });
		await page
			.getByRole('button', { exact: true, name: 'Stop' })
			.first()
			.click();
		await page.getByRole('button', { name: 'Run all' }).waitFor();
	});

	await check('one of someone else asks before it runs', async () => {
		await search('visits.ipynb', /visits\.ipynb/u);
		await cell(1).getByRole('heading').waitFor();
		await page.getByRole('button', { name: 'Run all' }).click();

		const dialog = page.getByRole('alertdialog', {
			name: 'Do you trust this notebook?',
		});

		await dialog.getByText('.venv').waitFor();
		await shot('07-trust');
		await dialog.getByRole('button', { name: 'Cancel' }).click();
		await dialog.waitFor({ state: 'hidden' });
		expect(
			await page.getByRole('button', { name: 'Run all' }).isEnabled(),
			'it ran with no trust',
		);
	});

	await check('a new one is a draft of the language asked for', async () => {
		await search('New notebook', /New notebook of TypeScript/u);
		await page
			.getByRole('article', { name: 'Cell 1: Code' })
			.locator('.cm-content')
			.click();
		await page.keyboard.type('const one: number = 1;');
		await page.locator('.cm-line span').first().waitFor();
		await shot('03-new');
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
