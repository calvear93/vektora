#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what is seen of the
 * objects of a database: the folders of each kind, what is of the system, the search in the
 * schemas that are closed and the filters, with what they leave on show. The core is imitated
 * (src/app/ipc/data.demo.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/objects-check.mjs [--shots <dir>]
 */
import { checks } from './check.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const tree = page.getByRole('tree', { name: /^Databases/ });
	const row = (name) => tree.getByRole('treeitem', { name });
	const search = page.getByRole('searchbox', { name: 'Filter by name' });
	const dialog = page.getByRole('dialog');
	const left = dialog.getByRole('region', { name: 'What is left' });
	const filterOf = async (name) => {
		await row(name).first().click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Filter of objects' }).click();
	};

	await page.getByRole('heading', { name: 'Vektora' }).waitFor();
	await page.keyboard.press('Control+Shift+X');

	await check(
		'each kind has its folder, and the system is hidden',
		async () => {
			await row(/^Shop localhost/).click();
			await row(/^customers/).waitFor();
			await row(/^best_customers/).waitFor();
			await row(/^Routines/).waitFor();
			expect(
				(await row(/^close_month/).count()) === 0,
				'the routines are open',
			);
			expect(
				(await row(/^information_schema/).count()) === 0,
				'the schema of the system is seen',
			);
			await row(/^Routines/).click();
			await row(/^close_month/).waitFor();
			await shot('kinds');
		},
	);

	await check('a search opens the way to what it finds', async () => {
		await row(/^Shop live/).click();
		await row(/^archive/).waitFor();
		await search.fill('2025');
		await page
			.getByText('Nothing with that name in what is open')
			.waitFor();
		await page
			.getByRole('button', { name: 'Look in 3 schemas that are closed' })
			.click();
		await row(/^orders_2025$/).waitFor();
		await row(/^orders_2025_stock/).waitFor();
		await shot('search');
		// what it opened is folded again by who wants it so
		await row(/^stock/).click();
		await row(/^orders_2025_stock/).waitFor({ state: 'detached' });
		await search.fill('');
		// what the search opened closes with it
		await row(/^orders_2025$/).waitFor({ state: 'detached' });
		await row(/^archive/).waitFor();
	});

	await check(
		'a filter is written with what it leaves at its side',
		async () => {
			await filterOf(/^Shop localhost/);
			await page.getByRole('menuitem', { name: 'New filter' }).click();
			await left.getByText('5 of 5 left').waitFor();
			await dialog.getByRole('textbox', { name: 'Text' }).fill('tmp_');
			await left.getByText('4 of 5 left').waitFor();
			await left.getByText('excluded: begins with tmp_').waitFor();
			await dialog.getByRole('button', { name: 'Include' }).click();
			await dialog
				.getByRole('combobox', { name: 'What it looks at' })
				.last()
				.selectOption('kind');
			await left.getByText('2 of 5 left').waitFor();
			await shot('filter');

			// one that cannot be read does not leave the tree empty
			await dialog.getByRole('button', { name: 'Exclude' }).click();
			await dialog
				.getByRole('combobox', { name: 'How' })
				.last()
				.selectOption('regex');
			await dialog
				.getByRole('textbox', { name: 'Text' })
				.last()
				.fill('(');
			await dialog.getByRole('alert').waitFor();
			await left.getByText('2 of 5 left').waitFor();
			await shot('filter-wrong');
			await dialog
				.getByRole('button', { name: 'Remove the rule' })
				.last()
				.click();
			await dialog
				.getByRole('textbox', { exact: true, name: 'Name' })
				.fill('Only tables');
			await dialog.getByRole('button', { name: 'Save and use' }).click();
			await dialog.waitFor({ state: 'detached' });
			await row(/^customers/).waitFor();
			await row(/^best_customers/).waitFor({ state: 'detached' });
			expect((await row(/^tmp_load/).count()) === 0, 'it is still there');
			await shot('filtered');
		},
	);

	await check('it is told, kept, used elsewhere and removed', async () => {
		await tree.getByRole('button', { name: /Only tables/ }).waitFor();
		await filterOf(/^Shop live/);
		await page
			.getByRole('menuitemcheckbox', { name: 'Only tables' })
			.click();
		await page.waitForFunction(
			() =>
				document.querySelectorAll('button[aria-label*="Only tables"]')
					.length === 2,
		);

		const kept = await page.evaluate(
			() => globalThis.__vektoraConfig().data,
		);

		expect(
			kept.filters.length === 1 &&
				Object.keys(kept.filterOf).length === 2,
			JSON.stringify(kept),
		);
		await tree
			.getByRole('button', { name: /Only tables/ })
			.first()
			.click();
		await dialog.getByText('It is used in 2 places').waitFor();
		await dialog.getByRole('button', { name: 'Remove the filter' }).click();
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: 'Remove the filter' })
			.click();
		await row(/^best_customers/).waitFor();
		expect(
			(await tree
				.getByRole('button', { name: /Only tables/ })
				.count()) === 0,
			'it is still told',
		);
	});

	await check('in a small window, dark, the dialog fits', async () => {
		await page.evaluate(() => {
			document.documentElement.dataset.theme = 'dark';
		});
		await page.setViewportSize({ height: 680, width: 820 });
		await filterOf(/^Shop localhost/);
		await page.getByRole('menuitem', { name: 'New filter' }).click();
		await left.waitFor();

		const over = await dialog.evaluate(
			(node) =>
				[...node.querySelectorAll('*')].filter(
					(one) =>
						one.scrollWidth > one.clientWidth + 1 &&
						['auto', 'scroll'].includes(
							getComputedStyle(one).overflowX,
						),
				).length,
		);

		await shot('filter-small-dark');
		expect(over === 0, `${over} parts scroll sideways`);
	});
});
