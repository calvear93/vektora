#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), a CSV as a table that
 * is read and written: its separator, the dates and the numbers of a column, the filters,
 * the colours of its columns, and what is written in its cells, with the text beside it.
 * The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/csv-check.mjs [--shots <dir>]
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

const { origin } = new URL(process.env.VEKTORA_URL ?? 'http://localhost:1420');
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];

const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};
const same = (found, wanted, what) =>
	expect(
		JSON.stringify(found) === JSON.stringify(wanted),
		`${what}: ${JSON.stringify(found)}, not ${JSON.stringify(wanted)}`,
	);

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

const VISITS = [
	'rut;patient;admission;amount;city',
	'01.234.567-8;Ángela;03/04/2026;1.234,50;"Viña; del Mar"',
	'12.345.678-9;Bruno;05/04/2026;98,00;Arica',
	'9.876.543-2;Carla;02/01/2026;10.500,00;Arica',
	'7.654.321-0;Diego;11/12/2025;7,25;Osorno',
].join('\n');

try {
	const context = await browser.newContext({
		permissions: ['clipboard-read', 'clipboard-write'],
		viewport: { height: 780, width: 1720 },
	});
	const page = await context.newPage();
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const check = async (name, run) => {
		try {
			await run();
			expect(problems.length === 0, problems.splice(0).join(' / '));
			results.push({ name, ok: true });
		} catch (error) {
			results.push({
				error: String(error).split('\n').slice(0, 5).join(' / '),
				name,
				ok: false,
			});
			await shot(`failed-${results.length}`);
			await page.keyboard.press('Escape');
		}
	};
	const grid = () => page.getByRole('grid');
	const cell = (name) =>
		grid().getByRole('gridcell', { exact: true, name }).first();
	const title = (name) =>
		grid().getByRole('columnheader', { exact: true, name });
	/** The values of a column, by its place. */
	const column = (place) =>
		grid()
			.locator(`[role=gridcell][aria-colindex="${place}"]`)
			.allTextContents();
	const menuOf = async (target, ...names) => {
		// a scroll closes a menu: what is out of sight is brought first
		await target.scrollIntoViewIfNeeded();
		await page.waitForTimeout(60);
		await target.click({ button: 'right' });
		await choose(...names);
	};
	const choose = async (...names) => {
		for (const name of names)
			await page
				.getByRole('menuitem', { exact: true, name })
				.or(page.getByRole('menuitemcheckbox', { exact: true, name }))
				.or(page.getByRole('menuitemradio', { exact: true, name }))
				.last()
				.click();
	};
	const source = () =>
		page
			.locator('.cm-content')
			.evaluate((element) =>
				[...element.querySelectorAll('.cm-line')].map(
					(line) => line.textContent,
				),
			);
	/** Writes the whole of the text, as a paste does. */
	const fill = async (text) => {
		await page.locator('.cm-content').click();
		await page.keyboard.press('Control+A');
		await page.evaluate((written) => {
			const data = new DataTransfer();

			data.setData('text/plain', written);
			document.querySelector('.cm-content').dispatchEvent(
				new ClipboardEvent('paste', {
					bubbles: true,
					cancelable: true,
					clipboardData: data,
				}),
			);
		}, text);
	};

	page.setDefaultTimeout(6000);
	page.on('console', (message) => {
		if (message.type() === 'error')
			problems.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await page.goto(origin, {
		timeout: 30_000,
		waitUntil: 'networkidle',
	});
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await page.getByRole('tab').first().waitFor();
	await page.keyboard.press('Control+Shift+E');
	await page.getByRole('treeitem', { exact: true, name: 'docs' }).click();
	await page
		.getByRole('treeitem', { exact: true, name: 'team.csv' })
		.dblclick();
	await grid().waitFor();
	await page.getByRole('radio', { name: 'Split' }).check();
	await page.getByRole('button', { exact: true, name: 'Edit' }).click();
	await fill(VISITS);
	await cell('Bruno').waitFor();

	await check('the separator is found, and can be another one', async () => {
		const button = page.getByRole('button', { name: /^Separator:/u });

		same(await button.textContent(), 'Semicolon', 'the one that was found');
		expect(
			await cell('Viña; del Mar').isVisible(),
			'a separator inside quotes is of the text',
		);
		await shot('01-table');
		await button.click();
		await shot('02-separator');
		await choose('Comma');
		await page.getByRole('button', { name: 'Separator: Comma' }).waitFor();
		await button.click();
		await choose('Automatic');
		await cell('Bruno').waitFor();
	});

	await check(
		'a code with a zero before it is a text, a number is not',
		async () => {
			const side = (name) =>
				cell(name).evaluate((one) => getComputedStyle(one).textAlign);

			same(await side('01.234.567-8'), 'start', 'the RUT');
			same(await side('10.500,00'), 'end', 'the amount');
			await title('amount').getByRole('button').click();
			same(
				await column(4),
				['7,25', '98,00', '1.234,50', '10.500,00'],
				'by amount',
			);
		},
	);

	await check(
		'dates that can be read in two ways say so, and are shown in another way',
		async () => {
			await menuOf(title('admission'), 'Read as', 'Day/month/year');
			await menuOf(title('admission'), 'Show as', 'YYYY-MM-DD');
			same(
				await column(3),
				['2025-12-11', '2026-04-05', '2026-04-03', '2026-01-02'],
				'as it is shown',
			);
			expect(
				(await source()).join('\n') === VISITS,
				'showing changed the file',
			);
			await menuOf(title('admission'), 'Sort ascending');
			same(
				await column(2),
				['Diego', 'Carla', 'Ángela', 'Bruno'],
				'by the date it reads',
			);
			await title('admission').click({ button: 'right' });
			await shot('03-title-menu');
			await page.keyboard.press('Escape');
		},
	);

	await check(
		'a filter leaves the rows with a value, and the summary counts them',
		async () => {
			await menuOf(title('city'), 'Filter…');
			await page.getByRole('checkbox', { name: /^Arica/u }).check();
			await shot('04-filter');
			await page
				.getByRole('button', { exact: true, name: 'Apply' })
				.click();
			await page.getByText('2 of 4 rows').waitFor();
			same(await column(2), ['Carla', 'Bruno'], 'the rows of Arica');
			await menuOf(title('amount'), 'Summary…');
			await page.getByText('10,598').waitFor();
			await shot('05-summary');
			await page.keyboard.press('Escape');
		},
	);

	await check(
		'what is written with a filter and an order goes to its row',
		async () => {
			await cell('Carla').dblclick();
			await page.keyboard.press('Control+A');
			await page.keyboard.type('Zoe "Z"');
			await shot('06-writing');
			await page.keyboard.press('Enter');
			same(
				await column(2),
				['Zoe "Z"', 'Bruno'],
				'it stays where it was',
			);
			expect(
				(await source()).join('\n') ===
					VISITS.replace('Carla', '"Zoe ""Z"""'),
				`the text is ${await source()}`,
			);
			await page.keyboard.press('Control+Z');
			await cell('Carla').waitFor();
			expect((await source()).join('\n') === VISITS, 'it was not undone');
			await page
				.getByRole('button', { exact: true, name: 'One filter' })
				.click();
		},
	);

	await check('cells are copied, cut and pasted with the keys', async () => {
		await menuOf(title('admission'), 'As in the file');
		await cell('Ángela').click();
		await page.keyboard.press('Shift+ArrowDown');
		await page.keyboard.press('Control+C');
		same(
			(await page.evaluate(() => navigator.clipboard.readText())).replace(
				/\r/gu,
				'',
			),
			'Ángela\nBruno',
			'what was copied',
		);
		await shot('07-range');
		await cell('Carla').click();
		await page.keyboard.press('Control+V');
		same(
			await column(2),
			['Ángela', 'Bruno', 'Ángela', 'Bruno'],
			'what was pasted',
		);
		await page.keyboard.press('Control+X');
		same(await column(2), ['Ángela', 'Bruno', '', ''], 'what was cut');
		await page.keyboard.press('Control+Z');
		await page.keyboard.press('Control+Z');
		expect((await source()).join('\n') === VISITS, 'it was not undone');
	});

	await check('a drag selects, and Delete empties what it took', async () => {
		const from = await cell('Bruno').boundingBox();
		const to = await cell('02/01/2026')
			.or(cell('2026-01-02'))
			.first()
			.boundingBox();

		await page.mouse.move(from.x + 10, from.y + 10);
		await page.mouse.down();
		await page.mouse.move(to.x + 20, to.y + 10, { steps: 6 });
		await page.mouse.up();
		same(
			await grid().locator('[aria-selected=true]').count(),
			4,
			'the cells it took',
		);
		await page.keyboard.press('Delete');
		same((await source())[2], '12.345.678-9;;;98,00;Arica', 'a row');
		await page.keyboard.press('Control+Z');
	});

	await check(
		'rows and columns are added, moved and taken away',
		async () => {
			await cell('Bruno').click();
			await menuOf(cell('Bruno'), 'Row', 'Insert below');
			same((await source())[3], ';;;;', 'the new row');
			await page.keyboard.press('Control+Z');
			await menuOf(cell('Bruno'), 'Row', 'Move up');
			same(
				(await column(2)).slice(0, 2),
				['Bruno', 'Ángela'],
				'moved up',
			);
			await page.keyboard.press('Control+Z');
			await menuOf(title('city'), 'Move to the left');
			same(
				(await source())[1],
				'01.234.567-8;Ángela;03/04/2026;"Viña; del Mar";1.234,50',
				'the column moved',
			);
			await page.keyboard.press('Control+Z');
			await menuOf(title('rut'), 'Delete');
			same(
				(await source())[2],
				'Bruno;05/04/2026;98,00;Arica',
				'one less',
			);
			await cell('Bruno').click();
			await page.keyboard.press('Control+Z');
			expect((await source()).join('\n') === VISITS, 'it was not undone');
		},
	);

	await check(
		'a conversion is looked at before, and taken back in one step',
		async () => {
			await menuOf(title('admission'), 'Convert to', 'YYYY-MM-DD');
			await page.getByText('4 cells change in the file').waitFor();
			await shot('08-convert');
			await page
				.getByRole('button', { exact: true, name: 'Convert' })
				.click();
			same(
				(await source())[1],
				'01.234.567-8;Ángela;2026-04-03;1.234,50;"Viña; del Mar"',
				'its date',
			);
			await cell('Bruno').click();
			await page.keyboard.press('Control+Z');
			expect((await source()).join('\n') === VISITS, 'it was not undone');

			const button = page.getByRole('button', { name: /^Separator:/u });

			await button.click();
			await choose('Convert to', 'Comma');
			await page
				.getByRole('button', { exact: true, name: 'Convert' })
				.click();
			same(
				(await source())[1],
				'01.234.567-8,Ángela,03/04/2026,"1.234,50","Viña; del Mar"',
				'with commas',
			);
			await cell('Bruno').click();
			await page.keyboard.press('Control+Z');
			expect((await source()).join('\n') === VISITS, 'it was not undone');
		},
	);

	await check('a column stays at the left, and another hides', async () => {
		await menuOf(title('patient'), 'Keep at the left');
		await menuOf(title('rut'), 'Hide');
		same(
			await grid()
				.getByRole('columnheader')
				.first()
				.getAttribute('aria-label'),
			'patient',
			'the first one',
		);
		await page
			.getByRole('button', { exact: true, name: 'Table options' })
			.click();
		await choose('Show the hidden column');
		await title('rut').waitFor();
	});

	await check(
		'the columns take colours, in the table and in the text',
		async () => {
			await page
				.getByRole('button', { exact: true, name: 'Table options' })
				.click();
			await shot('09-options');
			await choose('Columns in colors');
			await page.locator('.cm-column-1').first().waitFor();

			const colour = (target) =>
				target.first().evaluate((one) => getComputedStyle(one).color);

			same(
				await colour(cell('Bruno')),
				await colour(page.locator('.cm-column-1')),
				'the colour of a column',
			);
			await shot('10-rainbow');
		},
	);

	await check('a row with other fields is told, and gone to', async () => {
		await fill(`${VISITS}\n1;2\n`);
		await page.getByRole('button', { exact: true, name: '1' }).click();
		same(
			await grid().locator('[aria-selected=true]').first().textContent(),
			// the column that stays at the left is the first one
			'2',
			'the row it goes to',
		);
		await shot('11-irregular');
	});

	await check(
		'a quote that is not closed stops the writing, and is told',
		async () => {
			await fill('a,b\n1,2\n"3,4\n5,6');
			await page.getByText(/line 3 is never closed/u).waitFor();
			await shot('12-unclosed');
		},
	);

	await check(
		'a hundred thousand rows open, scroll and are written',
		async () => {
			await fill(
				[
					'name;value;day',
					...Array.from(
						{ length: 100_000 },
						(_, index) => `row ${index + 1};${index};2026-01-01`,
					),
				].join('\n'),
			);
			await page.getByText('100,000 rows').waitFor({ timeout: 15_000 });
			await page.getByRole('radio', { name: 'Preview' }).check();
			await cell('row 3').click();
			await page.keyboard.press('Control+End');
			await cell('row 100000').waitFor();
			await page.keyboard.press('Home');

			// from the key to the cell with what was written
			const took = await page.evaluate(async () => {
				const field = document.querySelector('[role=grid] textarea');
				const set = Object.getOwnPropertyDescriptor(
					HTMLTextAreaElement.prototype,
					'value',
				).set;

				set.call(field, 'last');
				field.dispatchEvent(new Event('input', { bubbles: true }));
				await new Promise(requestAnimationFrame);

				const start = performance.now();

				field.dispatchEvent(
					new KeyboardEvent('keydown', {
						bubbles: true,
						key: 'Enter',
					}),
				);

				while (
					![...document.querySelectorAll('[role=gridcell]')].some(
						({ textContent }) => textContent === 'last',
					)
				)
					await new Promise(requestAnimationFrame);

				return performance.now() - start;
			});

			console.log(
				`  a cell of 100,000 rows is written in ${Math.round(took)} ms`,
			);
			expect(took < 700, `it took ${Math.round(took)} ms`);
			await shot('13-long');
		},
	);

	expect(problems.length === 0, problems.join('\n'));
} finally {
	await browser.close();
}

for (const { error, name, ok } of results)
	console.log(`${ok ? '✓' : '✗'} ${name}${error ? `\n    ${error}` : ''}`);

process.exit(results.every(({ ok }) => ok) ? 0 : 1);
