#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), how a table is taken to
 * a file: the form with its first rows, the mappings that are kept, the list of the ones
 * that go in the background, one that is cut and goes on, and the settings. The core is
 * imitated (src/app/ipc/exports.demo.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/export-check.mjs [--shots <dir>]
 */
import { checks } from './check.lib.mjs';
import { applySettings, goToSetting, leaveSettings } from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const tree = page.getByRole('tree', { name: /^Databases/ });
	const row = (name) => tree.getByRole('treeitem', { name });
	const form = page.getByRole('dialog', { name: /^Export / });
	const list = page.getByRole('dialog', { name: 'Exports' });
	const sample = form.locator('pre');
	const column = (name) => form.getByLabel(`Name of ${name} in the file`);
	const open = async (table, connection) => {
		// one that is closing is still in the way
		await list.waitFor({ state: 'detached' });
		if (connection) await row(connection).click();
		await row(table).first().click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Export to a file' }).click();
		await form.waitFor();
	};
	const says = (locator, text) =>
		locator.filter({ hasText: text }).first().waitFor();

	await page.getByRole('heading', { name: 'Vektora' }).waitFor();
	await page.keyboard.press('Control+Shift+X');

	await check('the form says how the table is read, and why', async () => {
		await open(/^customers/, /^Shop localhost/);
		await form.getByText('the table has the primary key id').waitFor();
		await says(sample, 'id,name,city');
		expect(
			(await form.getByLabel('File', { exact: true }).inputValue()) ===
				String.raw`C:\Users\ana\Downloads\customers.csv`,
			'the file is not the one of the table',
		);
		await shot('form');
		await form.getByRole('radio', { name: /^Continuous read/ }).check();
		expect(
			(await form.getByLabel('Rows per page').count()) === 0,
			'one that is read in one go has pages',
		);
		await form.getByRole('radio', { name: /^Automatic/ }).check();
	});

	await check('columns are renamed, left out, moved and added', async () => {
		await form.getByRole('radio', { name: 'JSON', exact: true }).check();
		await column('city').fill('address.city');
		await form.getByLabel('Export preferences').click();
		await form.getByRole('button', { name: 'Fixed value' }).click();
		await form.getByLabel('The same value in each row').fill('CRM');
		await says(sample, '"address":{"city":"Valdivia"}');
		await says(sample, '"source":"CRM"');
		expect(
			!(await sample.textContent()).includes('preferences'),
			'a column that was left out is there',
		);
		await form.getByRole('button', { name: 'Move name, 2 of 7' }).focus();
		await page.keyboard.press('ArrowUp');
		await says(sample, /\[\s*\{"name":"Ana Rojas","id":1/);
		await form
			.getByLabel('File', { exact: true })
			.evaluate(({ value }) => value)
			.then((value) =>
				expect(value.endsWith('customers.json'), `it is ${value}`),
			);
		await shot('columns');
	});

	await check(
		'two with the same name are told before it starts',
		async () => {
			await column('active').fill('address');
			await form
				.getByRole('alert')
				.filter({ hasText: 'same name' })
				.waitFor();
			await column('active').fill('active');
			await form.getByRole('alert').waitFor({ state: 'detached' });
		},
	);

	await check('the mapping is kept, and does not start it', async () => {
		await form
			.getByRole('button', { name: 'Save these columns and format' })
			.click();
		await form.getByLabel('Name to use it again').fill('For the CRM');
		await page.keyboard.press('Enter');
		await form.getByLabel('Use a saved one…').waitFor();
		expect((await list.count()) === 0, 'it started');
	});

	await check(
		'it goes in the background, is paused and goes on',
		async () => {
			await form
				.getByRole('button', { name: 'Export in the background' })
				.click();
			await form.waitFor({ state: 'detached' });

			const job = list
				.getByRole('listitem')
				.filter({ hasText: 'customers.json' });

			await says(job, /rows · 42,000 per second/);
			await job.getByRole('button', { name: 'Pause' }).click();
			await says(job, 'Paused at');
			await shot('paused');
			await job.getByRole('button', { name: 'Resume' }).click();
			await job
				.getByRole('button', { name: 'Open the folder' })
				.waitFor({ timeout: 15_000 });
			expect(
				(await page.getByText('customers.json is ready').count()) === 0,
				'it is told over the list that says it',
			);
		},
	);

	await check('one that is cut says what is safe, and goes on', async () => {
		await page.keyboard.press('Escape');
		await list.waitFor({ state: 'detached' });
		await open(/^orders/);
		await form
			.getByLabel('File', { exact: true })
			.fill(String.raw`D:\out\cut.csv`);
		await page.keyboard.press('Enter');

		const job = list.getByRole('listitem').filter({ hasText: 'cut.csv' });

		await says(job, /rows are safe/);
		await job.getByText('the connection was lost').waitFor();
		await shot('cut');
		await page.keyboard.press('Escape');
		// it is told where one is, too
		await page
			.getByRole('contentinfo')
			.getByRole('button', { name: 'Exports' })
			.click();
		await job.getByRole('button', { name: 'Resume' }).click();
		await says(job, /took/);
		await job.getByRole('button', { name: 'Remove from the list' }).click();
		await job.waitFor({ state: 'detached' });
		await page.keyboard.press('Escape');
	});

	await check('a file that is there is replaced only when told', async () => {
		await open(/^orders/);
		await form
			.getByLabel('File', { exact: true })
			.fill(String.raw`D:\out\taken.csv`);
		await page.keyboard.press('Enter');
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: 'Cancel' })
			.click();
		await form.getByText('There is a file with that name').waitFor();
		await page.getByRole('alertdialog').waitFor({ state: 'detached' });
		await form
			.getByRole('button', { name: 'Export in the background' })
			.click();
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: 'Replace' })
			.click();
		await list.waitFor();
		await page.keyboard.press('Escape');
	});

	await check('what a query gives goes too, and all of a table', async () => {
		await row(/^orders/)
			.first()
			.dblclick();
		await page.getByRole('button', { name: 'Open as a file' }).click();
		await page
			.getByRole('menuitem', { name: 'All of it to a file' })
			.click();
		// all of a table that is looked at is read by its key
		await form.getByText('the table has the primary key id').waitFor();
		await shot('from-the-grid');
		await page.keyboard.press('Escape');
		await form.waitFor({ state: 'detached' });
	});

	await check('the settings say how it begins', async () => {
		await page.keyboard.press('Control+,');

		const settings = page.getByRole('dialog', { name: 'Settings' });

		await goToSetting(settings, 'data/exports');
		await settings
			.getByLabel('Format', { exact: true })
			.selectOption('tsv');
		await shot('settings');
		await applySettings(page);
		await leaveSettings(page);
		await open(/^customers/);
		expect(
			(
				await form.getByLabel('File', { exact: true }).inputValue()
			).endsWith('.tsv'),
			'it does not begin with the format of the settings',
		);
	});
});
