#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the rows of a table
 * that are changed in the grid: with the keys and the menu, what waits to be saved, what
 * is asked before it is lost, and what is told when it cannot be. The core is imitated
 * (src/app/ipc/data.demo.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/data-edit-check.mjs [--shots <dir>]
 */
import { checks } from './check.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const tree = page.getByRole('tree', { name: 'Databases' });
	const row = (name) => tree.getByRole('treeitem', { name });
	const grid = page.getByRole('grid', { name: 'Rows of the result' });
	const cell = (at, column) =>
		grid.locator(`[data-row="${at}"][data-column="${column}"]`);
	const bar = page.getByRole('group', { name: 'Changes to save' });
	const question = page.getByRole('alertdialog');
	const editor = page.getByRole('textbox', { name: 'Query', exact: true });
	const writing = page.getByRole('textbox', { name: /^New value of/ });
	const is = async (at, column, text) => {
		const now = await cell(at, column).textContent();

		expect(now === text, `${at},${column}: "${now}" and not "${text}"`);
	};
	const menu = async (at, column, name) => {
		await cell(at, column).click({ button: 'right' });
		await page.getByRole('menuitem', { name }).click();
	};
	const run = async (text) => {
		await editor.click();
		await page.keyboard.press('Control+a');
		await page.keyboard.insertText(text);
		await page.keyboard.press('Control+Enter');
	};

	await page.getByRole('heading', { name: 'Vektora' }).waitFor();
	await page.keyboard.press('Control+Shift+X');
	await row(/^Shop localhost/).click();
	await row(/^orders/).dblclick();
	await grid.waitFor();

	await check('two presses write over a cell, and Enter goes on', async () => {
		await cell(0, 3).dblclick();
		await writing.waitFor();
		expect((await writing.inputValue()) === 'paid', 'it is not its value');
		await shot('writing');
		await page.keyboard.type("it's sent");
		await page.keyboard.press('Enter');
		await is(0, 3, "it's sent");
		await bar.getByText('1 row with changes to save').waitFor();
		expect(
			(await cell(1, 3).getAttribute('data-current')) === 'true',
			'it did not go to the next one',
		);
	});

	await check('F2 and Enter write, Tab goes to the side', async () => {
		await page.keyboard.press('F2');
		await page.keyboard.type('late');
		await page.keyboard.press('Shift+Tab');
		await is(1, 3, 'late');
		await page.keyboard.press('Enter');
		await writing.waitFor();
		await page.keyboard.type('12.50');
		await page.keyboard.press('Tab');
		await is(1, 2, '12.50');
		await bar.getByText('2 rows with changes').waitFor();
	});

	await check('Escape leaves it as it was', async () => {
		await page.keyboard.press('F2');
		await page.keyboard.type('nothing');
		await page.keyboard.press('Escape');
		await is(1, 3, 'late');
		await page.keyboard.press('ArrowDown');
		expect(
			(await cell(2, 3).getAttribute('data-current')) === 'true',
			'the keyboard is not in the grid',
		);
	});

	await check('what is not a number is not taken', async () => {
		await cell(2, 2).dblclick();
		await page.keyboard.type('10,5');
		await page.keyboard.press('Enter');
		await grid.getByText('That is not a number').waitFor();
		await shot('wrong');
		await writing.waitFor();
		await page.keyboard.press('Escape');
		await bar.getByText('2 rows with changes').waitFor();
	});

	await check('a long text has lines of its own', async () => {
		await cell(3, 3).dblclick();
		await page.keyboard.type('one');
		await page.keyboard.press('Shift+Enter');
		await page.keyboard.type('two');
		await shot('lines');

		const box = await writing.boundingBox();

		expect(box.height > 40, `${box.height}px tall`);
		await page.keyboard.press('Enter');
		await menu(3, 3, 'Undo the changes of the row');
		await is(3, 3, 'paid');
	});

	await check('the menu puts NULL, copies and takes away', async () => {
		await menu(2, 3, 'Set to NULL');
		await is(2, 3, 'NULL');
		await menu(4, 3, 'Delete the row');
		expect(
			(await grid.locator('[data-edit="removed"]').count()) === 1,
			'it is not marked',
		);
		await cell(4, 3).dblclick();
		expect((await writing.count()) === 0, 'one that goes away is written');
		await page.keyboard.press('Escape');
		await menu(1, 3, 'Duplicate the row');

		const added = grid.locator('[data-edit="added"]');

		await added.waitFor();
		expect(
			(await added.textContent()) === '+default212.50late',
			await added.textContent(),
		);
		await bar.getByText('5 rows with changes').waitFor();
		await shot('changes');
		await page.evaluate(() => {
			document.documentElement.dataset.theme = 'dark';
		});
		await page.waitForTimeout(500);
		await shot('changes-dark');
		await page.evaluate(() => {
			document.documentElement.dataset.theme = 'light';
		});
	});

	await check('a new row begins to be written', async () => {
		await page.getByRole('button', { name: 'Add a row' }).click();
		await writing.waitFor();
		await page.keyboard.type('9001');
		await page.keyboard.press('Tab');
		await page.keyboard.press('F2');
		await page.keyboard.type('7');
		await page.keyboard.press('Enter');
		await is(201, 0, '9001');
		await is(201, 1, '7');
		await is(201, 2, 'default');
	});

	await check('the statements are read before', async () => {
		await bar.getByRole('button', { name: 'See the SQL' }).click();

		const told = await question.textContent();

		for (const text of [
			`SET "status" = 'it''s sent' WHERE "id" = 1`,
			'DELETE FROM "public"."orders" WHERE "id" = 5',
			'INSERT INTO "public"."orders" ("id", "customer_id") VALUES (9001, 7)',
		])
			expect(told.includes(text), `${text} is not in ${told}`);
		await shot('sql');
		await page.keyboard.press('Escape');
		await question.waitFor({ state: 'detached' });
	});

	await check('what would lose them asks first', async () => {
		await grid.focus();
		await page.keyboard.press('Control+Home');
		await page.getByRole('button', { name: 'Next page' }).click();
		await question.getByText('Discard the changes').waitFor();
		await page.keyboard.press('Escape');
		await question.waitFor({ state: 'detached' });
		await is(0, 3, "it's sent");
		expect(
			!(await editor.textContent()).includes('OFFSET'),
			'the page is another one, with the rows of this one',
		);
		await page.keyboard.press('Control+Shift+W');
		await question.waitFor();
		await page.waitForTimeout(300);
		await shot('closing');
		await page.keyboard.press('Escape');
		await question.waitFor({ state: 'detached' });
		await is(0, 3, "it's sent");
	});

	await check('they are saved, and the rows are read again', async () => {
		await bar.getByRole('button', { exact: true, name: 'Save' }).click();
		await bar.waitFor({ state: 'detached' });
		await page.waitForFunction(
			() =>
				document.querySelector('[data-row="4"][data-column="0"]')
					?.textContent === '6',
		);
		await is(0, 3, "it's sent");
		await is(1, 2, '12.50');
		await is(2, 3, 'NULL');
	});

	await check('one that cannot be made says which, and none is', async () => {
		await cell(0, 3).dblclick();
		await page.keyboard.type('mine');
		await page.keyboard.press('Enter');
		await page.keyboard.press('F2');
		await page.keyboard.type('too late');
		await page.keyboard.press('Enter');
		await bar.getByRole('button', { exact: true, name: 'Save' }).click();
		await bar.getByText('Nothing was saved.').waitFor();
		await bar.getByText('Somebody changed that row').waitFor();
		await shot('refused');
		await bar.getByRole('button', { name: 'Row 2' }).click();
		expect(
			(await cell(1, 3).getAttribute('data-current')) === 'true',
			'it did not go to the row',
		);
		await is(0, 3, 'mine');
		await bar.getByRole('button', { name: 'Discard' }).click();
		await bar.waitFor({ state: 'detached' });
		await is(0, 3, "it's sent");
	});

	await check('what is moved or sorted is written in its place', async () => {
		await grid
			.getByRole('columnheader', { name: 'status' })
			.click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Move to the left' }).click();
		await cell(0, 2).dblclick();
		await page.keyboard.type('moved');
		await page.keyboard.press('Enter');
		await is(0, 2, 'moved');
		await bar.getByRole('button', { name: 'See the SQL' }).click();
		expect(
			(await question.textContent()).includes(
				`SET "status" = 'moved' WHERE "id" = 1`,
			),
			await question.textContent(),
		);
		await page.keyboard.press('Escape');
		await question.waitFor({ state: 'detached' });
		await bar.getByRole('button', { name: 'Discard' }).click();
	});

	await check('where it cannot be done, it says why', async () => {
		await run('select status, total from orders');
		await grid
			.getByRole('columnheader', { name: 'customer_id' })
			.waitFor({ state: 'detached' });
		await cell(0, 0).click();
		await page.keyboard.press('F2');
		await page.getByText('the whole primary key').first().waitFor();
		await cell(0, 0).click({ button: 'right' });
		await page
			.getByRole('menuitem', { name: /^Not editable/ })
			.waitFor();
		await shot('not-editable');
		await page.keyboard.press('Escape');
		expect(
			(await page.getByRole('button', { name: 'Add a row' }).count()) ===
				0,
			'a row can be added',
		);
	});

	await check('in production they are read before each time', async () => {
		await row(/Shop live/).click();
		await row(/Shop live/).dblclick();
		await page.locator('[data-production]').waitFor();
		await run('select * from customers');
		await cell(0, 1).dblclick();
		await page.keyboard.type('Ana Soto');
		await page.keyboard.press('Enter');
		await bar.getByRole('button', { exact: true, name: 'Save' }).click();
		await question.getByText('“Shop live” is production').waitFor();
		await question.getByText(`SET "name" = 'Ana Soto'`).waitFor();
		await shot('production');
		await page.keyboard.press('Escape');
		await question.waitFor({ state: 'detached' });
		await bar.getByText('1 row with changes').waitFor();
		await bar.getByRole('button', { exact: true, name: 'Save' }).click();
		await question.getByRole('button', { name: 'Save' }).click();
		await bar.waitFor({ state: 'detached' });
		await is(0, 1, 'Ana Soto');
	});
});
