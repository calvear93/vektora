#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the rows of a table:
 * the pages that are asked of the server, the order it gives them in, and the columns that
 * are hidden, moved and pinned. The core is imitated (src/app/ipc/data.demo.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/grid-check.mjs [--shots <dir>]
 */
import { checks } from './check.lib.mjs';
import { applySettings, goToSetting, leaveSettings } from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const tree = page.getByRole('tree', { name: /^Databases/ });
	const row = (name) => tree.getByRole('treeitem', { name });
	const grid = page.getByRole('grid', { name: 'Rows of the result' });
	const pages = page.getByRole('navigation', { name: 'Pages of the table' });
	const editor = page.getByRole('textbox', { exact: true, name: 'Query' });
	const title = (name) =>
		grid.getByRole('columnheader', { exact: true, name });
	const cell = (line, column) =>
		grid.locator(`[data-row="${line}"][data-column="${column}"]`);
	const names = () =>
		grid
			.getByRole('columnheader')
			.evaluateAll((all) =>
				all
					.filter(({ dataset }) => dataset.title)
					.map((one) =>
						one.textContent.trim().replace(/[^\w]+$/u, ''),
					),
			);
	const written = async () =>
		(await editor.innerText()).replaceAll(/\s+/gu, ' ');
	const until = async (what, expected) => {
		for (let tries = 0; tries < 40; tries += 1) {
			if ((await what()) === expected) return;
			await page.waitForTimeout(50);
		}
		throw new Error(`${await what()} is not ${expected}`);
	};
	const menu = async (name, item) => {
		await title(name).click({ button: 'right' });
		await page.getByRole('menuitem', { exact: true, name: item }).click();
	};

	await page.getByRole('heading', { name: 'Vektora' }).waitFor();
	await page.keyboard.press('Control+Shift+X');
	await row(/^Shop localhost/).click();
	await row(/^orders/).dblclick();
	await grid.waitFor();

	await check('a table is read a page at a time, to its end', async () => {
		await pages.getByText('Rows 1 to 200').waitFor();
		expect(
			await pages
				.getByRole('button', { name: 'Previous page' })
				.isDisabled(),
			'there is a page before the first',
		);
		await pages.getByRole('button', { name: 'Next page' }).click();
		await pages.getByText('Rows 201 to 400').waitFor();
		await until(() => cell(0, 0).textContent(), '201');
		// the numbers of the rows go on
		await grid.getByText('201', { exact: true }).nth(1).waitFor();
		// in the order of its key: two pages never have the same row
		await until(
			written,
			'SELECT * FROM "public"."orders" ORDER BY "id" LIMIT 200 OFFSET 200;',
		);
		await shot('page');
		await pages.getByRole('button', { name: 'Next page' }).click();
		await pages.getByText('Rows 401 to 600').waitFor();
		await pages.getByRole('button', { name: 'Next page' }).click();
		await pages.getByText('Rows 601 to 640, the last ones').waitFor();
		expect(
			await pages.getByRole('button', { name: 'Next page' }).isDisabled(),
			'there is a page after the last',
		);
		await pages.getByRole('button', { name: 'First page' }).click();
		await pages.getByText('Rows 1 to 200').waitFor();
	});

	await check(
		'a title asks the server for its order, of all the rows',
		async () => {
			await title('id').getByRole('button').first().click();
			// it is in that order already: the next press turns it over
			await until(() => cell(0, 0).textContent(), '640');
			expect(
				(await title('id').getAttribute('aria-sort')) === 'descending',
				'it does not say so',
			);
			await pages.getByRole('button', { name: 'Next page' }).click();
			await until(() => cell(0, 0).textContent(), '440');
			await pages.getByRole('button', { name: 'First page' }).click();
			await until(() => cell(0, 0).textContent(), '640');
		},
	);

	await check('a page has as many rows as it is asked', async () => {
		await pages.getByRole('combobox').selectOption('100');
		await pages.getByText('Rows 1 to 100').waitFor();
		expect((await written()).includes('LIMIT 100'), await written());
	});

	await check(
		'columns are hidden, and come back to their place',
		async () => {
			await menu('customer_id', 'Hide');
			await until(async () => (await names()).join(), 'id,total,status');
			await page.getByRole('button', { name: 'Columns' }).click();
			await shot('columns');
			await page
				.getByRole('checkbox', { name: 'customer_id' })
				.check({ force: true });
			await until(
				async () => (await names()).join(),
				'id,customer_id,total,status',
			);
			await page.keyboard.press('Escape');
		},
	);

	await check(
		'a title is dragged to another place, and is not sorted',
		async () => {
			const from = await title('status')
				.getByRole('button')
				.first()
				.boundingBox();
			const to = await title('customer_id').boundingBox();

			await page.mouse.move(from.x + 10, from.y + from.height / 2);
			await page.mouse.down();
			await page.mouse.move(to.x + 60, to.y + to.height / 2, {
				steps: 6,
			});
			await grid.locator('[data-drop="before"]').waitFor();
			await shot('drag');
			await page.mouse.move(to.x + 12, to.y + to.height / 2, {
				steps: 4,
			});
			await page.mouse.up();
			await until(
				async () => (await names()).join(),
				'id,status,customer_id,total',
			);
			expect(
				!(await written()).includes('"status"'),
				'it was sorted when it was let go',
			);
			// the next page is seen the same way
			await pages.getByRole('button', { name: 'Next page' }).click();
			await pages.getByText('Rows 101 to 200').waitFor();
			await until(
				async () => (await names()).join(),
				'id,status,customer_id,total',
			);
			// what is copied is what is seen
			await cell(0, 1).click();
			await page.keyboard.press('Shift+ArrowRight');
			await page.keyboard.press('Control+c');
			await until(
				async () =>
					(
						await page.evaluate(() =>
							navigator.clipboard.readText(),
						)
					).split(/\r?\n/u)[0],
				'status\tcustomer_id',
			);
		},
	);

	await check('a pinned column stays while the rest scrolls', async () => {
		await row(/^customers/).dblclick();
		await title('created_at').waitFor();
		await page.setViewportSize({ height: 720, width: 960 });
		await menu('name', 'Pin to the left');
		await until(async () => (await names())[0], 'name');

		const left = async () => (await title('name').boundingBox()).x;
		const before = await left();

		await cell(0, 0).click();
		await page.keyboard.press('End');
		await page.waitForTimeout(150);

		const scrolled = await grid.evaluate((node) =>
			Math.max(
				node.scrollLeft,
				...[...node.querySelectorAll('*')].map((one) => one.scrollLeft),
				node.parentElement.scrollLeft,
			),
		);

		expect(scrolled > 20, `it did not scroll: ${scrolled}`);
		expect(Math.abs((await left()) - before) < 1, 'it moved');

		const pinned = await cell(0, 0).boundingBox();
		const top = await page.evaluate(
			([x, y]) =>
				document.elementFromPoint(x, y)?.closest('[data-column]')
					?.dataset.column,
			[pinned.x + pinned.width / 2, pinned.y + pinned.height / 2],
		);

		expect(top === '0', `under column ${top}`);
		await shot('pinned');
		await page.evaluate(() => {
			document.documentElement.dataset.theme = 'dark';
		});
		await page.waitForTimeout(300);
		await shot('pinned-dark');
	});

	await check('in a narrow window its bar is one line', async () => {
		const { height } = await pages.boundingBox();

		expect(height < 44, `it is ${height} high`);
		expect(
			await pages.evaluate(
				(node) =>
					node.scrollWidth <= node.clientWidth &&
					[...node.querySelectorAll('span')].every(
						(one) =>
							one.scrollWidth <= one.clientWidth + 1 ||
							!one.textContent.startsWith('Rows'),
					),
			),
			'it does not fit',
		);
		await shot('narrow');
	});

	await check('a page cut by the limit skips no row', async () => {
		await page.setViewportSize({ height: 860, width: 1440 });
		await page
			.getByRole('combobox', { name: 'Rows to bring' })
			.selectOption('100');
		await row(/^orders/).dblclick();
		await pages.getByRole('combobox').selectOption('200');
		await pages.getByText('Rows 1 to 100', { exact: true }).waitFor();
		await pages.getByRole('button', { name: 'Next page' }).click();
		await pages.getByText('Rows 101 to 200', { exact: true }).waitFor();
	});

	await check(
		'the settings say how many rows, and how they are read',
		async () => {
			await page.keyboard.press('Control+,');

			const settings = page.getByRole('dialog', { name: 'Settings' });

			await goToSetting(settings, 'data/results');
			await settings
				.getByRole('combobox', { name: 'Rows of a page' })
				.selectOption('100');
			await settings
				.getByRole('combobox', { name: 'Dates' })
				.selectOption('dayFirst');
			await settings
				.getByRole('combobox', { name: 'A value that is not there' })
				.selectOption('∅');
			await shot('settings');
			await applySettings(page);
			await leaveSettings(page);
			await row(/^customers/).dblclick();
			await grid.getByText('10-01-2026 09:30:00Z').first().waitFor();
			await grid.getByText('∅', { exact: true }).first().waitFor();

			// an open tab keeps its own; one that is opened begins with the new one
			await page.keyboard.press('Control+Shift+W');
			await row(/^customers/).dblclick();
			await pages.getByText('Rows 1 to 100', { exact: true }).waitFor();
		},
	);
});
