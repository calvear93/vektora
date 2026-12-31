#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the databases: their
 * tree, the form of a connection, the editor of queries, its results and what asks before
 * it writes. The core is imitated (src/app/ipc/data.demo.ts): no server is reached.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/data-check.mjs [--shots <dir>]
 */
import { checks } from './check.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const tree = page.getByRole('tree', { name: 'Databases' });
	const row = (name) => tree.getByRole('treeitem', { name });
	const editor = page.getByRole('textbox', { name: 'Query', exact: true });
	const grid = page.getByRole('grid', { name: 'Rows of the result' });
	const messages = page.getByRole('tab', { name: 'Messages' });
	const pane = page.locator('[data-query-editor]');
	const write = async (text) => {
		await editor.click();
		await page.keyboard.press('Control+a');
		await page.keyboard.insertText(text);
	};
	// Windows keeps its own line ends
	const clipboard = async () =>
		(await page.evaluate(() => navigator.clipboard.readText())).replaceAll(
			'\r\n',
			'\n',
		);

	await page.getByRole('heading', { name: 'Vektora' }).waitFor();

	await check(
		'its view opens with the keys and lists the connections',
		async () => {
			await page.keyboard.press('Control+Shift+X');
			await row(/^Shop localhost/).waitFor();
			await row(/Cache/).waitFor();
			expect(
				(await row(/Shop live/).textContent()).includes('Production'),
				'production has no mark',
			);
			await shot('tree');
		},
	);

	await check(
		'a connection opens down to the columns of a table',
		async () => {
			await row(/^Shop localhost/).click();
			// its only schema opens with it
			await row(/^customers/).click();
			await row(/^city/).waitFor();
			await shot('tree-open');
		},
	);

	await check('two presses on a table show its first rows', async () => {
		await row(/^orders/).dblclick();
		await grid.waitFor();
		expect(
			(await editor.textContent()).includes(
				'SELECT * FROM "public"."orders" LIMIT 200;',
			),
			await editor.textContent(),
		);
		expect(
			(await grid.getAttribute('aria-rowcount')) === '201',
			await grid.getAttribute('aria-rowcount'),
		);
		await shot('rows');
	});

	const condition = page.getByRole('textbox', {
		name: 'Condition of the rows',
	});
	const counted = (rows) =>
		page.waitForFunction(
			(wanted) =>
				document
					.querySelector('[role=grid]')
					?.getAttribute('aria-rowcount') === String(wanted + 1),
			rows,
		);

	await check('a row that was not brought is asked for', async () => {
		const search = page.getByRole('searchbox', {
			name: 'Search in the rows',
		});

		expect(
			(await search.getAttribute('placeholder')) ===
				'Search in 200 rows brought',
			await search.getAttribute('placeholder'),
		);
		await search.fill('no such thing');
		await page.getByText('Nothing in the 200 rows').waitFor();
		await search.fill('');
		await condition.fill('id = 555');
		await page.keyboard.press('Enter');
		await counted(1);
		await grid.getByText('555', { exact: true }).waitFor();
		expect(
			(await editor.textContent()).includes('WHERE id = 555'),
			await editor.textContent(),
		);
		expect(
			await condition.evaluate((field) => field === document.activeElement),
			'the keyboard went away from it',
		);
		await shot('where');
		await page.setViewportSize({ height: 700, width: 1000 });
		await page.waitForTimeout(400);
		await shot('where-narrow');

		const past = await condition.evaluate((field) => {
			const bar = field.closest('form');

			return bar.scrollWidth - bar.clientWidth;
		});

		expect(past <= 0, `the bar is ${past}px too wide`);
		await page.setViewportSize({ height: 860, width: 1440 });
		await page.waitForTimeout(400);
	});

	await check('a condition is no way to run something else', async () => {
		await condition.fill('id = 1; drop table orders');
		await page.keyboard.press('Enter');
		await page.getByText('Only a condition').waitFor();
		expect(
			!(await editor.textContent()).includes('drop'),
			'it was written',
		);
		await page.getByRole('button', { name: 'Remove the filter' }).click();
		await counted(200);
	});

	await check('the value of a cell is a filter too', async () => {
		await grid
			.locator('[data-row="1"][data-column="3"]')
			.click({ button: 'right' });
		await page
			.getByRole('menuitem', { name: 'Filter by this value' })
			.click();
		await page.waitForFunction(() =>
			[...document.querySelectorAll('[data-column="3"][data-row]')].every(
				({ textContent }) => textContent === 'sent',
			),
		);
		expect(
			(await condition.inputValue()) === `"status" = 'sent'`,
			await condition.inputValue(),
		);
	});

	await check('a key goes to its row, and back', async () => {
		await shot('keys');
		await grid
			.locator('[data-row="0"][data-column="1"]')
			.click({ modifiers: ['Control'] });
		await grid.getByText('Bruno Díaz').waitFor();
		await counted(1);
		expect(
			(await condition.inputValue()) === '"id" = 2',
			await condition.inputValue(),
		);
		await page.keyboard.press('Control+Alt+ArrowLeft');
		await grid
			.getByRole('columnheader', { name: 'customer_id' })
			.waitFor();
	});

	await check('a row is read whole, and followed from there', async () => {
		await grid.locator('[data-row="0"][data-column="0"]').click();
		await page.keyboard.press('Space');
		await page
			.getByRole('radio', { name: 'Row' })
			.check({ force: true });

		const whole = page.getByRole('complementary', { name: 'Row 1' });

		await whole.getByText('customer_id').waitFor();
		await whole.getByText('sent').waitFor();
		await shot('row');
		await page.evaluate(() => {
			document.documentElement.dataset.theme = 'dark';
		});
		await page.waitForTimeout(500);
		await shot('row-dark');
		await page.evaluate(() => {
			document.documentElement.dataset.theme = 'light';
		});
		await whole
			.getByRole('button', { name: 'Go to the row of customers' })
			.click();
		await grid.getByText('Bruno Díaz').waitFor();
		await page.keyboard.press('Control+Shift+W');
		await grid
			.getByRole('columnheader', { name: 'customer_id' })
			.waitFor();
		await grid.locator('[data-row="0"][data-column="0"]').click();
		await page.keyboard.press('Space');
		await page
			.getByRole('radio', { name: 'Value' })
			.check({ force: true });
		await grid.focus();
		await page.keyboard.press('Escape');
	});

	await check('what the person writes has no bar over it', async () => {
		await write('select id from orders');
		await condition.waitFor({ state: 'detached' });
	});

	await check('production is apart, and folds', async () => {
		const group = page.locator('[data-group="production"]');

		await group.click();
		await row(/Shop live/).waitFor({ state: 'detached' });
		await group.click();
		await row(/Shop live/).waitFor();
		expect(
			(await row(/^Shop localhost/).textContent()).includes('Connected'),
			'it does not say that it is connected',
		);
	});

	await check(
		'Ctrl+Enter runs only the statement of the cursor',
		async () => {
			await write('select 1;\n\nselect * from customers');
			await page.keyboard.press('Control+Enter');
			await grid.getByText('Ana Rojas').first().waitFor();
			expect(
				(await page.locator('[data-result]:not([data-result="messages"])').count()) === 1,
				'more than one was run',
			);
			await page.getByText('only the first 1,000').waitFor();
			await editor.click();
			await page.keyboard.press('Control+Shift+Enter');
			// each is called by its table, and by its place when it is of none
			await page.getByRole('tab', { name: /^Result 1/ }).waitFor();
			await page
				.locator('[data-result]', { hasText: /^customers/ })
				.waitFor();
		},
	);

	await check('many rows are scrolled with few drawn', async () => {
		await grid.focus();
		await page.keyboard.press('Control+End');
		await grid.locator('[data-row="999"]').first().waitFor();
		const drawn = await grid.locator('[role=row]').count();
		expect(drawn < 80, `${drawn} rows drawn`);
		await page.keyboard.press('Control+Home');
		await grid.locator('[data-row="0"]').first().waitFor();
	});

	await check('a title sorts: up, down and as it came', async () => {
		const title = grid.getByRole('columnheader', { name: 'name' });
		const first = () =>
			grid.locator('[data-row="0"][data-column="0"]').textContent();

		await title.getByRole('button').click();
		expect(
			(await title.getAttribute('aria-sort')) === 'ascending',
			'not sorted',
		);
		await title.getByRole('button').click();
		expect((await first()) === '5', await first());
		await title.getByRole('button').click();
		expect((await first()) === '1', await first());
	});

	await check('cells are taken with the keys and copied', async () => {
		await grid.focus();
		await page.keyboard.press('Control+Home');
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press('Shift+ArrowDown');
		await page.keyboard.press('Shift+ArrowRight');
		await page.keyboard.press('Control+c');
		await page.waitForTimeout(100);
		expect(
			(await clipboard()) ===
				'name\tcity\nAna Rojas\tValdivia\nBruno Díaz\tArica',
			JSON.stringify(await clipboard()),
		);
	});

	await check('its menu copies as statements', async () => {
		await grid
			.locator('[data-row="0"][data-column="1"]')
			.click({ button: 'right' });
		await page
			.getByRole('menuitem', { exact: true, name: 'Copy as' })
			.click();
		await page
			.getByRole('menuitem', { exact: true, name: 'INSERT' })
			.click();
		await page.waitForTimeout(100);
		expect(
			(await clipboard()).startsWith('INSERT INTO customers ("name"'),
			await clipboard(),
		);
	});

	await check('a whole value is read beside the rows', async () => {
		await grid.locator('[data-row="1"][data-column="3"]').dblclick();
		const value = page.getByRole('complementary', {
			name: 'Value of preferences',
		});

		await value.waitFor();
		expect(
			(await value.locator('pre').textContent()).includes(
				'\n  "language": "es"',
			),
			await value.locator('pre').textContent(),
		);
		await shot('value');
		await grid.focus();
		await page.keyboard.press('Escape');
		await value.waitFor({ state: 'detached' });
	});

	await check('a search leaves the rows that have it', async () => {
		await page
			.getByRole('searchbox', { name: 'Search in the rows' })
			.fill('temuco');
		await page.waitForFunction(
			() =>
				Number(
					document
						.querySelector('[role=grid]')
						.getAttribute('aria-rowcount'),
				) < 400,
		);
		await page
			.getByRole('searchbox', { name: 'Search in the rows' })
			.fill('');
	});

	await check('an error says why and goes to its line', async () => {
		await write('select 1;\n\nselect *\nfrom nothing_here');
		await page.keyboard.press('Control+Enter');
		await page
			.getByText('relation "nothing_here" does not exist')
			.waitFor();
		await page.getByRole('button', { name: 'Go to line 4' }).click();
		await page.waitForFunction(
			() =>
				[
					...document.querySelectorAll(
						'[data-query-editor] .cm-line',
					),
				].findIndex((line) =>
					line.classList.contains('cm-activeLine'),
				) === 3,
		);
		await shot('error');
	});

	await check(
		'what empties a table asks first, telling all of it',
		async () => {
			await write('delete from orders;\ndrop table customers');
			await page.keyboard.press('Control+Shift+Enter');
			const question = page.getByRole('alertdialog');

			await question.waitFor();
			const told = await question.textContent();
			expect(
				told.includes('delete from orders') &&
					told.includes('drop table customers'),
				told,
			);
			await shot('question');
			await page.keyboard.press('Escape');
			await question.waitFor({ state: 'detached' });
			await page.getByText('relation "nothing_here"').waitFor();
			await page.keyboard.press('Control+Shift+Enter');
			await question.getByRole('button', { name: 'Run' }).click();
			await page.getByText('1 row changed').first().waitFor();
		},
	);

	await check('something long is stopped', async () => {
		await write('select pg_sleep(20)');
		await page.keyboard.press('Control+Enter');
		await page.getByRole('button', { name: 'Stop' }).click();
		await page.getByText('it was stopped').waitFor();
	});

	await check('names are completed from the database', async () => {
		await write('select * from cust');
		await page.keyboard.press('Control+ ');
		await page
			.locator('.cm-tooltip-autocomplete')
			.getByText('customers')
			.first()
			.waitFor();
		await page.keyboard.press('Escape');
	});

	await check('typing in the editor stays in it', async () => {
		await write('');
		await page.keyboard.type('select 7');
		expect(
			(await editor.textContent()) === 'select 7',
			await editor.textContent(),
		);
		// a scratch that is not run asks nothing to be closed
		expect((await messages.count()) === 1, 'no messages');
	});

	await check(
		'a shortcut of the app is not one of the editor too',
		async () => {
			// by itself, the editor deletes the line the cursor is in
			await page.keyboard.press('Control+Shift+K');

			const search = page.getByRole('combobox', { name: 'Search' });

			await search.waitFor();
			await page.keyboard.press('Escape');
			await search.waitFor({ state: 'detached' });
			expect(
				(await editor.textContent()) === 'select 7',
				`the line is gone: ${await editor.textContent()}`,
			);
		},
	);

	await check('in production, a plain write asks too', async () => {
		await row(/Shop live/).dblclick();
		await page.locator('[data-production]').waitFor();
		await write('insert into orders values (1)');
		await page.keyboard.press('Control+Enter');
		const question = page.getByRole('alertdialog');

		await question.getByText('“Shop live” is production').waitFor();
		await shot('production');
		await page.keyboard.press('Escape');
		await question.waitFor({ state: 'detached' });
		expect((await pane.count()) > 0, 'the editor is gone');
	});

	await check('one that only reads does not ask: it refuses', async () => {
		await row(/Cache/).dblclick();
		await write('SET a 1');
		await page.keyboard.press('Control+Enter');
		await page.getByText('this connection only reads').waitFor();
	});

	await check(
		'an address that is pasted fills a new connection',
		async () => {
			await page.getByRole('button', { name: 'New connection' }).click();
			const form = page.getByRole('dialog', { name: 'New connection' });

			await form.waitFor();
			expect(
				await form
					.getByRole('switch', { name: 'Read only' })
					.isChecked(),
				'it does not begin as read only',
			);
			const server = form.getByRole('textbox', {
				name: 'Server',
				exact: true,
			});
			const user = form.getByRole('textbox', { name: 'User' });

			// one that is being written is not read: it would empty what is filled
			await user.fill('ana');
			await server.pressSequentially('postgres://');
			expect(
				(await user.inputValue()) === 'ana',
				'typing emptied the form',
			);
			await server.fill('');
			await server.evaluate((field, text) => {
				const data = new DataTransfer();

				data.setData('text', text);
				field.dispatchEvent(
					new ClipboardEvent('paste', {
						bubbles: true,
						cancelable: true,
						clipboardData: data,
					}),
				);
			}, 'postgresql://eva:secret@db.example.com:6432/people');
			expect((await user.inputValue()) === 'eva', 'no user');
			expect(
				(await server.inputValue()) === 'db.example.com',
				'the address stayed where the server goes',
			);
			await form
				.getByRole('button', { name: 'Test the connection' })
				.click();
			await form.getByText('Connected, it answers in 3 ms').waitFor();
			await shot('form');
			await form
				.getByRole('button', { exact: true, name: 'Save' })
				.click();
			await form.waitFor({ state: 'detached' });
			await row(/^people/).waitFor();
		},
	);

	await check('one that cannot be reached says so', async () => {
		await page.getByRole('button', { name: 'New connection' }).click();
		const form = page.getByRole('dialog', { name: 'New connection' });

		await form
			.getByRole('radio', { name: 'InterSystems IRIS' })
			.check({ force: true });
		await form
			.getByRole('textbox', { name: 'Server', exact: true })
			.fill('nowhere.example.com');
		await form.getByRole('textbox', { name: 'Namespace' }).fill('USER');
		await form.getByRole('button', { name: 'Test the connection' }).click();
		await form.getByText('The server cannot be found').first().waitFor();
		await shot('form-iris');

		// IRIS is reached by its web server: the port of its drivers is told apart
		const port = form.getByRole('spinbutton', { name: 'Web port' });

		await port.fill('1972');
		await form.getByText('1972 is the port of the superserver').waitFor();
		await shot('form-iris-superserver');

		// the address of its portal, pasted where the server goes, fills the rest
		const server = form.getByRole('textbox', {
			exact: true,
			name: 'Server',
		});

		await server.fill('');
		await server.focus();
		await page.evaluate(() =>
			navigator.clipboard.writeText(
				'https://iris.example.com/dev/csp/sys/UtilHome.csp?$NAMESPACE=APP',
			),
		);
		await page.keyboard.press('Control+V');
		await page.waitForTimeout(300);
		expect(
			(await server.inputValue()) === 'iris.example.com' &&
				(await port.inputValue()) === '443' &&
				(await form
					.getByRole('textbox', { name: 'Namespace' })
					.inputValue()) === 'APP',
			`the address did not fill it: ${await server.inputValue()}:${await port.inputValue()}`,
		);
		expect(
			(await form.getByText('is the port of the superserver').count()) ===
				0,
			'the notice of the port stayed',
		);
		await form.getByRole('button', { name: 'Options' }).click();
		expect(
			(await form
				.getByRole('textbox', { name: 'Path of the web server' })
				.inputValue()) === '/dev',
			'the path of its web server was not filled',
		);
		await shot('form-iris-pasted');
		await form.getByRole('button', { name: 'Cancel' }).click();
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: /discard|leave/i })
			.click();
		await form.waitFor({ state: 'detached' });
	});

	await check('a filter leaves the tables with that name', async () => {
		// the question gives the keyboard back once it is gone
		await page.getByRole('alertdialog').waitFor({ state: 'detached' });
		await page
			.getByRole('searchbox', { name: 'Filter by name' })
			.fill('ord');
		await row(/^customers/).waitFor({ state: 'detached' });
		await row(/^orders/).waitFor();
		await page.getByRole('searchbox', { name: 'Filter by name' }).fill('');
	});

	await check('a connection is drawn, and what is missing is told', async () => {
		await row(/^public/).click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Draw it as a diagram' }).click();
		await page.locator('svg [data-table="view:waiting_orders"]').waitFor();
		await page
			.getByText('The server did not let the parameters be read.')
			.waitFor();
		await shot('drawn');
	});

	await check('a connection is removed after asking', async () => {
		await row(/^people/).click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Remove' }).click();
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: 'Remove' })
			.click();
		await row(/^people/).waitFor({ state: 'detached' });
	});
});
