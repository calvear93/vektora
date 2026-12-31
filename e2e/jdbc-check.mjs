#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the other way to a
 * database: which engine goes by JDBC, the versions of its drivers and where they come
 * from, a jar of one's own, and what a connection says when something is missing. The core
 * is imitated (src/app/ipc/jdbc.demo.ts): nothing is downloaded, nor run.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/jdbc-check.mjs [--shots <dir>]
 */
import { checks } from './check.lib.mjs';
import { applySettings, goToSetting, leaveSettings } from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const form = page.getByRole('dialog', { name: /connection$|^Edit/u });
	const button = (name) => form.getByRole('button', { exact: true, name });
	const part = (name) =>
		form
			.getByRole('navigation', { name: 'Parts of the connection' })
			.getByRole('button', { name })
			.click();
	const card = form.getByRole('status').filter({ has: page.locator('h4') });
	const download = page.getByRole('dialog', { name: /^JDBC driver of/u });
	const trust = page.getByRole('alertdialog');
	const version = form.getByLabel('Version of the driver');

	await page.getByRole('heading', { name: 'Vektora' }).waitFor();
	await page.keyboard.press('Control+Shift+X');
	await page.getByRole('button', { name: 'New connection' }).click();
	await form.waitFor();
	await form
		.getByRole('textbox', { exact: true, name: 'Server' })
		.fill('db.example.com');

	await check(
		'a connection says what it goes by, and changes it',
		async () => {
			await form.getByText('PostgreSQL, by the native engine').waitFor();
			await part(/^Driver/u);
			expect(
				await form.getByRole('radio', { name: /^Native/u }).isChecked(),
				'the native engine is not the usual one',
			);
			await shot('native');
			await form
				.getByRole('radio', { name: /^JDBC/u })
				.check({ force: true });
			await form.getByText('PostgreSQL, by its JDBC driver').waitFor();
			await version.waitFor();
			await shot('by-jdbc');
		},
	);

	await check('with no driver it says so, and brings it', async () => {
		await button('Test the connection').click();
		await card.getByText('The JDBC driver is missing').waitFor();
		await card
			.getByRole('button', { name: 'Use the native engine' })
			.waitFor();
		await shot('missing');
		await card.getByRole('button', { name: 'Download the driver' }).click();
		await download.getByLabel('Version of the driver').waitFor();
		await shot('version');
		await download
			.getByRole('button', { name: 'Download and use' })
			.click();
		await download.waitFor({ state: 'detached' });
		await card.getByText('Connected', { exact: true }).waitFor();
	});

	await check('a jar of the person only runs after a yes', async () => {
		await version.selectOption({ label: 'A .jar of this computer…' });
		await trust.waitFor();
		await shot('trust');
		await trust.getByRole('button', { name: 'Cancel' }).click();
		expect((await version.inputValue()) === '', 'it was taken with no yes');
	});

	await check('one that is native again is tried that way', async () => {
		await version.selectOption({ label: 'Another version…' });
		await download
			.getByLabel('Version of the driver')
			.selectOption('42.6.0');
		await download
			.getByRole('button', { name: 'Download and use' })
			.click();
		await download.waitFor({ state: 'detached' });
		expect(
			(await version.inputValue()) === '42.6.0',
			`version: ${await version.inputValue()}`,
		);
		await form
			.getByRole('radio', { name: /^Native/u })
			.check({ force: true });
		await version.waitFor({ state: 'detached' });
		await button('Test the connection').click();
		await card.getByText('Connected', { exact: true }).waitFor();
	});

	await check('IRIS asks for the port of each way', async () => {
		await part('General');
		await form.getByRole('radio', { name: 'InterSystems IRIS' }).check({
			force: true,
		});
		await form.getByLabel('Web port').waitFor();
		await part(/^Driver/u);
		await form
			.getByRole('radio', { name: /^JDBC/u })
			.check({ force: true });
		await part('General');

		const port = form.getByLabel('Port', { exact: true });

		expect(
			(await port.getAttribute('placeholder')) === '1972',
			`port: ${await port.getAttribute('placeholder')}`,
		);
		await port.fill('52773');
		await form.getByText('52773 is a port of the web').waitFor();
	});

	await check('an engine of only JDBC begins with its address', async () => {
		await form.getByRole('radio', { name: 'JDBC' }).check({ force: true });
		await form
			.getByLabel('Driver', { exact: false })
			.selectOption('oracle');

		const address = form.getByLabel('JDBC address');

		expect(
			(await address.inputValue()).startsWith('jdbc:oracle:thin:'),
			await address.inputValue(),
		);
		await form.getByText('Another engine, by its JDBC driver').waitFor();
		await shot('only-jdbc');
		await part(/^Driver/u);
		expect(
			(await form.getByRole('radio').count()) === 0,
			'it offers a native engine there is not',
		);
		await button('Test the connection').click();
		await card.getByText('The JDBC driver is missing').waitFor();
		expect(
			(await card
				.getByRole('button', { name: 'Use the native engine' })
				.count()) === 0,
			'it offers a native engine there is not',
		);
		await button('Cancel').click();
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: /Discard|Leave|Drop/u })
			.click();
		await form.waitFor({ state: 'detached' });
	});

	const settings = page.getByRole('dialog', { name: 'Settings' });

	await page.keyboard.press('Control+Comma');
	await goToSetting(settings, 'data/drivers');
	const row = (name) =>
		settings
			.getByRole('row')
			.filter({ has: page.getByText(name, { exact: true }) });

	await check('the settings say how each driver is', async () => {
		await row('PostgreSQL').getByText('Downloaded and checked').waitFor();
		await row('SQL Server').getByText('Not used').waitFor();
		await row('Oracle').getByText('Only by JDBC').waitFor();
		await shot('settings');
	});

	await check('an engine goes by JDBC once it is applied', async () => {
		await row('SQL Server').getByRole('radio', { name: 'JDBC' }).check({
			force: true,
		});
		await row('SQL Server').getByText('Not downloaded yet').waitFor();
		await row('SQL Server')
			.getByRole('button', { name: /^Version of/u })
			.click();
		await download
			.getByRole('button', { name: 'Download and use' })
			.click();
		await row('SQL Server').getByText('Downloaded and checked').waitFor();
	});

	await check('a jar of the person is marked as theirs', async () => {
		await row('Oracle')
			.getByRole('button', { name: /^Choose a .jar/u })
			.click();
		await trust.getByRole('button', { name: 'Yes, I trust it' }).click();
		await row('Oracle').getByText('Yours').waitFor();
	});

	await check(
		'a source is added only over https, with its password',
		async () => {
			await settings
				.getByRole('button', { name: 'Add a source' })
				.click();

			const source = page.getByRole('dialog', { name: 'Add a source' });
			const address = source.getByRole('textbox', { name: /^Address/u });

			await address.fill('http://nexus.test/maven');
			await source.getByRole('button', { name: 'Accept' }).click();
			await source
				.getByText('It has to be an https address.')
				.first()
				.waitFor();
			await address.fill('https://nexus.test/maven');
			await source
				.getByLabel(/^Password/u)
				.first()
				.fill('s3cret');
			await source.getByRole('button', { name: 'Accept' }).click();
			await source.waitFor({ state: 'detached' });
			await settings
				.getByText('https://nexus.test/maven, with a password kept')
				.waitFor();
			await shot('sources');
		},
	);

	await check('a driver nobody knows is added by its name', async () => {
		await settings
			.getByRole('button', { name: 'Add another driver' })
			.click();

		const driver = page.getByRole('dialog', { name: 'Add another driver' });

		await driver
			.getByRole('textbox', { name: /^Name\b(?! in)/u })
			.fill('Trino');
		await driver
			.getByRole('textbox', { name: /^Name in Maven/u })
			.fill('trino');
		await driver.getByText('It is written group:name').waitFor();
		await driver
			.getByRole('textbox', { name: /^Name in Maven/u })
			.fill('io.trino:trino-jdbc');
		await driver.getByRole('button', { name: 'Accept' }).click();
		await row('Trino').getByText('Not downloaded yet').waitFor();
	});

	await check('it is what a new connection begins with', async () => {
		await applySettings(page);
		await leaveSettings(page);
		await page.getByRole('button', { name: 'New connection' }).click();
		await form
			.getByRole('radio', { name: 'SQL Server' })
			.check({ force: true });
		await form.getByText('SQL Server, by its JDBC driver').waitFor();
		await form.getByRole('radio', { name: 'JDBC' }).check({ force: true });
		await form
			.getByLabel('Driver', { exact: false })
			.selectOption({ label: 'Trino' });
	});
});
