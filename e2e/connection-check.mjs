#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), how a database is
 * connected to: the parts of its form, the steps of a try, what is said of each cause and
 * where it takes the person, how each connection is in the tree, and the settings of all
 * of them. The core is imitated (src/app/ipc/data.demo.ts): no server is reached.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/connection-check.mjs [--shots <dir>]
 */
import { checks } from './check.lib.mjs';
import { applySettings, goToSetting, leaveSettings } from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const tree = page.getByRole('tree');
	const row = (name) => tree.getByRole('treeitem', { name });
	const form = page.getByRole('dialog', { name: /connection$|^Edit/u });
	const field = (name) => form.getByRole('textbox', { exact: true, name });
	const button = (name) => form.getByRole('button', { exact: true, name });
	const part = (name) =>
		form
			.getByRole('navigation', { name: 'Parts of the connection' })
			.getByRole('button', { name })
			.click();
	const card = form.getByRole('status').filter({ has: page.locator('h4') });
	const steps = () =>
		form
			.locator('ol > li')
			.evaluateAll((all) =>
				all.map((one) => one.dataset.state).join(' '),
			);
	const test = async (values) => {
		await part('General');
		for (const [name, value] of Object.entries(values))
			await (
				name === 'Database'
					? form.getByRole('textbox', { name: /^Database/u })
					: field(name)
			).fill(value);
		await button('Test the connection').click();
		await card.waitFor();
	};
	const focused = () =>
		page.evaluate(() => document.activeElement?.id ?? 'nothing');

	await page.getByRole('heading', { name: 'Vektora' }).waitFor();
	await page.keyboard.press('Control+Shift+X');
	await row(/^Shop localhost/).waitFor();
	await page.getByRole('button', { name: 'New connection' }).click();
	await form.waitFor();

	await check('one that works tells its four steps', async () => {
		await test({ Server: 'db.example.com', User: 'ana', Database: 'shop' });
		expect(
			(await steps()) === 'done done done done',
			`steps: ${await steps()}`,
		);
		await card.getByText('Connected', { exact: true }).waitFor();
		await shot('worked');
	});

	for (const [name, values, title, action, where, expected] of [
		[
			'a server nobody knows',
			{ Server: 'nowhere.example.com' },
			'The server cannot be found',
			'Correct the server',
			'connection-host',
			'failed none none none',
		],
		[
			'a port with nobody',
			{ Server: 'stopped.example.com' },
			'Nothing answers in that port',
			'Change the port',
			'connection-port',
			'failed none none none',
		],
		[
			'a wrong password',
			{ Server: 'db.example.com', User: 'nobody' },
			'Wrong user or password',
			'Write the password',
			'connection-password',
			'done done failed none',
		],
		[
			'a database that is not there',
			{ Database: 'missing', User: 'ana' },
			'That database does not exist',
			'Choose another',
			'connection-database',
			'done done done failed',
		],
		[
			'a certificate that is not trusted',
			{ Database: 'shop', Server: 'self-signed.example.com' },
			'The certificate is not trusted',
			'Add the certificate',
			'connection-caFile',
			'done failed none none',
		],
	])
		await check(`${name} is told, and leads to its field`, async () => {
			await test(values);
			await card.getByRole('heading', { name: title }).waitFor();
			expect((await steps()) === expected, `steps: ${await steps()}`);
			await shot(where);
			await card.getByRole('button', { name: action }).click();
			expect((await focused()) === where, `focus: ${await focused()}`);
		});

	await check('its certificate is picked, and then it works', async () => {
		await form
			.getByRole('button', { name: 'Browse for the file' })
			.first()
			.click();
		await page.waitForFunction(() =>
			document
				.getElementById('connection-caFile')
				?.value.endsWith('.pem'),
		);
		await shot('safety');
		await button('Test the connection').click();
		await card.getByText('Connected', { exact: true }).waitFor();
	});

	await check('one with no answer is waited for longer', async () => {
		await test({ Server: 'silent.example.com' });
		await card
			.getByRole('heading', { name: 'did not answer in time' })
			.waitFor();
		await card.getByRole('button', { name: 'Wait 60 s' }).click();
		await card.getByText('60 seconds went by').waitFor();
		await part('Options');
		expect(
			(await form
				.getByRole('spinbutton', { name: 'Wait to connect (seconds)' })
				.inputValue()) === '60',
			'the time was not kept',
		);
		await shot('options');
	});

	await check(
		'who lacks a permission takes away what to ask for',
		async () => {
			await test({ Server: 'db.example.com', User: 'guest' });
			await card
				.getByRole('button', { name: 'Copy the request' })
				.click();

			const copied = await page.evaluate(() =>
				navigator.clipboard.readText(),
			);

			expect(copied.includes('“guest”'), copied);
		},
	);

	await check('a try is left half way', async () => {
		await part('General');
		await field('Server').fill('slow.example.com');
		await button('Test the connection').click();
		await form.locator('li[data-state="now"]').waitFor();
		await shot('trying');
		await button('Stop the test').click();
		await form.locator('ol').waitFor({ state: 'detached' });
		expect((await card.count()) === 0, 'it says something of a try left');
	});

	await check('a tunnel is chosen among the machines of ssh', async () => {
		await part('SSH tunnel');
		await form
			.getByRole('switch', { name: 'Go through an SSH tunnel' })
			.click();
		const machine = form.getByRole('combobox', { name: 'Machine' });

		expect((await machine.inputValue()) === 'bastion', 'no machine');
		await shot('tunnel');
	});

	await check('an address that is pasted fills the form', async () => {
		await part('General');
		await button('Paste an address').click();
		await field('Address of the database').fill(
			'postgres://eva:word@db.example.com:6000/people',
		);
		expect((await field('User').inputValue()) === 'eva', 'no user');
		await field('Address of the database').waitFor({ state: 'detached' });
	});

	await check(
		'with a folder it goes under it, and it opens as it is kept',
		async () => {
			await form.getByRole('combobox', { name: 'Folder' }).fill('Sales');
			await form
				.getByRole('textbox', { name: /^Name/u })
				.fill('Invoices');
			await button('Colour').click();

			const colors = page.getByRole('dialog', { name: /colou?r/iu });

			await colors.waitFor();
			await shot('color');
			await colors.getByRole('button', { name: /^Use/u }).click();
			await colors.waitFor({ state: 'detached' });
			await button('Test the connection').click();
			await card.getByRole('button', { name: 'Save and open' }).click();
			await form.waitFor({ state: 'detached' });

			const folder = page.locator('[data-group="folder:Sales"]');

			await folder.waitFor();
			await page
				.getByRole('tree', { name: 'Databases: Sales' })
				.getByRole('treeitem', { name: /^customers/u })
				.waitFor();
			await shot('tree');
		},
	);

	await check(
		'one that fails says why in the tree, and is put right from there',
		async () => {
			await row(/^Invoices/).click({ button: 'right' });
			await page
				.getByRole('menuitem', { name: 'Edit the connection' })
				.click();
			await field('User').fill('nobody');
			await button('Save').click();
			await form.waitFor({ state: 'detached' });
			await row(/^Invoices.*Wrong user or password/u).waitFor();
			await shot('tree-failed');
			await row(/^Invoices/)
				.getByRole('button', { name: 'Write the password' })
				.click();
			await form.waitFor();
			await page.waitForFunction(
				() => document.activeElement?.id === 'connection-password',
			);
			await page.keyboard.press('Escape');
			await form.waitFor({ state: 'detached' });
		},
	);

	await check('one that takes long is left from the tree', async () => {
		await row(/^Invoices/).click({ button: 'right' });
		await page
			.getByRole('menuitem', { name: 'Edit the connection' })
			.click();
		await field('Server').fill('slow.example.com');
		await button('Save').click();
		await form.waitFor({ state: 'detached' });
		await row(/^Invoices.*Connecting/u).waitFor();
		await shot('tree-opening');
		await row(/^Invoices/)
			.getByRole('button', { name: 'Cancel' })
			.click();
		await row(/^Invoices.*(?:stopped|With an error)/iu).waitFor();
	});

	await check('the settings of all of them wait for Apply', async () => {
		await page.keyboard.press('Control+,');

		const settings = page.getByRole('dialog', { name: 'Settings' });

		await settings.waitFor();
		await goToSetting(settings, 'data');

		const reads = settings.getByRole('switch', {
			name: 'New connections are read only',
		});

		expect(await reads.isChecked(), 'they do not begin as read only');
		await reads.click();
		await shot('settings');
		await applySettings(page);
		await leaveSettings(page);
		await page.getByRole('button', { name: 'New connection' }).click();
		expect(
			!(await form
				.getByRole('switch', { name: 'Read only' })
				.isChecked()),
			'a new one still begins as read only',
		);
		await page.keyboard.press('Escape');
	});
});
