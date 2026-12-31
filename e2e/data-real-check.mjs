// @ts-check
/**
 * Checks, in the built app, what only its core can answer for: a database of SQLite that is
 * looked through, drawn, asked, written to and taken to a file, also when the app is closed in the
 * middle, a query that comes back without being run, a BPMN
 * diagram, and the versions that are kept of a file. The database and the files are made by
 * this script in a folder of its own.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/data-real-check.mjs [--shots <dir>]
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9375);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (!exe) throw new Error('VEKTORA_EXE says which app is checked');
if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
const check = async (name, run) => {
	try {
		results.push({ name, ok: true, ...(await run()) });
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 3).join(' '),
			name,
			ok: false,
		});
	}
};
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

/** Runs the app on settings of its own, and what is asked of its page. */
const withApp = async (seed, run, { args = [], configDir, keeps = false }) => {
	if (seed)
		writeFileSync(join(configDir, 'config.json'), JSON.stringify(seed));

	const app = spawn(exe, args, {
		env: {
			...process.env,
			// the theme of the app is written in the folder of Claude: not in the one of the person
			CLAUDE_CONFIG_DIR: join(configDir, 'claude'),
			VEKTORA_CONFIG_DIR: configDir,
			WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
		},
		stdio: 'ignore',
	});
	let browser;

	try {
		for (let tries = 0; !browser; tries += 1)
			try {
				browser = await chromium.connectOverCDP(
					`http://127.0.0.1:${port}`,
				);
			} catch (error) {
				if (tries > 40) throw error;

				await sleep(500);
			}

		const page = browser
			.contexts()
			.flatMap((context) => context.pages())
			.find((candidate) => !candidate.url().startsWith('devtools://'));

		page.setDefaultTimeout(40_000);
		await page.getByRole('tab').first().waitFor();
		await run(page);
	} finally {
		await browser?.close().catch(() => undefined);
		if (process.platform === 'win32')
			try {
				execFileSync(
					'taskkill',
					['/pid', String(app.pid), '/t', '/f'],
					{
						stdio: 'ignore',
					},
				);
			} catch {
				// it had ended already
			}
		else app.kill();
		await sleep(1500);
		// the web view lets go of its files a moment after it ends
		if (keeps) return;

		rmSync(configDir, {
			force: true,
			maxRetries: 10,
			recursive: true,
			retryDelay: 400,
		});
	}
};

const shot = async (page, name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};

const folder = mkdtempSync(join(tmpdir(), 'vektora-data-'));
const configDir = mkdtempSync(join(tmpdir(), 'vektora-data-config-'));
const file = join(folder, 'shop.db');
const ROWS = 50_000;

/** What the database holds, asked with nothing of the app. */
const ask = (sql) => {
	const database = new DatabaseSync(file);

	try {
		return database.prepare(sql).get();
	} finally {
		database.close();
	}
};

{
	const database = new DatabaseSync(file);

	database.exec(`
		CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, city TEXT, photo BLOB);
		CREATE TABLE runs (at TEXT);
		CREATE TABLE sales (id INTEGER PRIMARY KEY, note TEXT);
		CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers ON DELETE CASCADE, note TEXT);
		CREATE INDEX by_customer ON orders (customer_id, note);
		CREATE VIEW recent AS SELECT id, note FROM orders;
		CREATE TRIGGER told AFTER INSERT ON orders BEGIN SELECT 1; END;
		WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${ROWS})
		INSERT INTO customers SELECT i, 'Person ' || i, CASE WHEN i % 3 THEN 'Ñuñoa' END, x'00ff' FROM n;
		INSERT INTO sales SELECT id * 2, name || ', ' || coalesce(city, '') FROM customers;
		INSERT INTO orders VALUES (1, 40321, 'it''s here');
	`);
	database.close();
}
writeFileSync(join(folder, 'notes.txt'), 'the first text\n');
writeFileSync(
	join(folder, 'order.bpmn'),
	`<?xml version="1.0"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d">
	<bpmn:process id="p">
		<bpmn:startEvent id="a" name="It begins"/>
		<bpmn:userTask id="b" name="Look at it"/>
		<bpmn:endEvent id="c" name="It ends"/>
		<bpmn:sequenceFlow id="f" sourceRef="a" targetRef="b"/>
		<bpmn:sequenceFlow id="g" sourceRef="b" targetRef="c"/>
	</bpmn:process>
</bpmn:definitions>
`,
);

const openFile = async (page, name) => {
	await page.keyboard.press('Control+P');
	await page.getByRole('combobox', { name: 'Search' }).fill(name);
	await page.getByRole('option', { name }).first().waitFor();
	await page.keyboard.press('Enter');
	await page
		.locator('[data-tab-id][data-active]', { hasText: name })
		.waitFor();
};
const parts = (page) => {
	const tree = page.getByRole('tree', { name: 'Databases' });

	return {
		editor: page.getByRole('textbox', { exact: true, name: 'Query' }),
		grid: page.getByRole('grid', { name: 'Rows of the result' }),
		question: page.getByRole('alertdialog'),
		row: (name) => tree.getByRole('treeitem', { name }),
		write: async (text) => {
			await page
				.getByRole('textbox', { exact: true, name: 'Query' })
				.click();
			await page.keyboard.press('Control+a');
			await page.keyboard.insertText(text);
		},
	};
};

/** Asks for a table to be taken to a file, in the form. */
const takeOut = async (page, name, change) => {
	const form = page.getByRole('dialog', { name: 'Export sales' });

	await parts(page)
		.row(/^sales/u)
		.click({ button: 'right' });
	await page.getByRole('menuitem', { name: 'Export to a file' }).click();
	await form.getByText('the primary key id').waitFor();
	await form.getByText('Person 1, ').first().waitFor();
	await form
		.getByRole('textbox', { exact: true, name: 'File' })
		.fill(join(folder, name));
	await change?.(form);
	await form
		.getByRole('button', { name: 'Export in the background' })
		.click();
	await form.waitFor({ state: 'detached' });

	return page
		.getByRole('dialog', { name: 'Exports' })
		.getByRole('listitem')
		.filter({ hasText: name });
};
const textOf = (name) => readFileSync(join(folder, name), 'utf8');

await withApp(
	// what it offers the first time would be in the way
	{ window: { railOffered: true } },
	async (page) => {
		const { editor, grid, question, row, write } = parts(page);
		const problems = [];

		page.setDefaultTimeout(12_000);
		page.on('console', (entry) => {
			if (entry.type() === 'error') problems.push(entry.text());
		});
		await sleep(2000);

		await check('a file of SQLite is connected to', async () => {
			await page.keyboard.press('Control+Shift+X');
			await page
				.getByRole('button', { name: 'New connection' })
				.first()
				.click();

			const form = page.getByRole('dialog', { name: 'New connection' });

			await form
				.getByRole('radio', { name: 'SQLite' })
				.check({ force: true });
			await form.getByRole('textbox', { name: 'File' }).fill(file);
			await form
				.getByRole('button', { name: 'Test the connection' })
				.click();
			await form.getByText(/Connected, it answers in/u).waitFor();
			await shot(page, 'form');
			await form
				.getByRole('button', { exact: true, name: 'Save' })
				.click();
			await form.waitFor({ state: 'detached' });
			await row(/^shop/u).waitFor();
		});

		await check('its tables and columns are there', async () => {
			await row(/^shop/u).click();
			// its only database opens with it
			await row(/^customers/u).click();
			await row(/^city/u).waitFor();
			await shot(page, 'tree');
		});

		await check('many rows come, up to what was asked', async () => {
			await row(/^customers/u).dblclick();
			await grid.getByText('Person 1', { exact: true }).waitFor();
			await write('select * from customers');

			const start = Date.now();

			await page.keyboard.press('Control+Enter');
			// with little room it is there and not on show: the search says it too
			await page
				.getByText('only the first 1,000')
				.waitFor({ state: 'attached' });
			await grid.getByText('Ñuñoa').first().waitFor();
			await shot(page, 'rows');

			return { ms: Date.now() - start };
		});

		await check('one that was not brought is asked for', async () => {
			const condition = page.getByRole('textbox', {
				name: 'Condition of the rows',
			});

			await row(/^customers/u).dblclick();
			await condition.waitFor();
			await condition.fill('id = 49999');
			await page.keyboard.press('Enter');
			await grid.getByText('Person 49999', { exact: true }).waitFor();
			await condition.fill('id = 1; delete from customers');
			await page.keyboard.press('Enter');
			await page.getByText('Only a condition').waitFor();
			expect(
				ask('select count(*) n from customers').n === ROWS,
				'something was deleted',
			);
		});

		await check('a key goes to its row', async () => {
			await row(/^orders/u).dblclick();
			await grid.getByText("it's here").waitFor();
			await grid
				.locator('[data-row="0"][data-column="1"][data-link]')
				.click({ modifiers: ['Control'] });
			await grid.getByText('Person 40321', { exact: true }).waitFor();
			await shot(page, 'followed');
		});

		await check('a table goes to a file, whole', async () => {
			for (const [name, way] of [
				['by-key.csv', /^By key/u],
				['at-once.csv', /^Parallel ranges/u],
				['in-one-go.csv', /^Continuous read/u],
			]) {
				const job = await takeOut(page, name, async (form) => {
					await form.getByRole('radio', { name: way }).check();
				});

				await job
					.getByRole('button', { name: 'Open the folder' })
					.waitFor();
				await page.keyboard.press('Escape');
				await job.waitFor({ state: 'detached' });
			}

			const lines = textOf('by-key.csv').split('\r\n');

			expect(lines.length === ROWS + 2, `${lines.length} lines`);
			expect(lines[3] === '6,"Person 3, "', lines[3]);
			for (const other of ['at-once.csv', 'in-one-go.csv'])
				expect(
					textOf(other) === textOf('by-key.csv'),
					`${other} is another`,
				);
		});

		await check('a connection that reads does not write', async () => {
			await write("insert into runs values ('now')");
			await page.keyboard.press('Control+Enter');
			await page.getByText('this connection only reads').waitFor();
			expect(ask('select count(*) n from runs').n === 0, 'it wrote');
		});

		await check('something long is stopped', async () => {
			await write(
				'with recursive n(i) as (select 1 union all select i + 1 from n) select count(*) from n',
			);
			await page.keyboard.press('Control+Enter');
			await sleep(600);
			await page.getByRole('button', { name: 'Stop' }).click();
			await page.getByText('it was stopped').waitFor();
		});

		await check(
			'one that writes asks before it empties a table',
			async () => {
				await row(/^shop/u).click({ button: 'right' });
				await page
					.getByRole('menuitem', { name: 'Edit the connection' })
					.click();

				const form = page.getByRole('dialog', { name: /Edit/u });

				await form
					.getByRole('switch', { name: 'Read only' })
					.uncheck({ force: true });
				await form
					.getByRole('button', { exact: true, name: 'Save' })
					.click();
				await form.waitFor({ state: 'detached' });
				await write(
					"insert into runs values ('once');\ndelete from customers",
				);
				await page.keyboard.press('Control+Shift+Enter');
				await question.waitFor();
				await shot(page, 'question');
				await page.keyboard.press('Escape');
				await question.waitFor({ state: 'detached' });
				expect(
					ask('select count(*) n from customers').n === ROWS &&
						ask('select count(*) n from runs').n === 0,
					'it ran without an answer',
				);
				await page.keyboard.press('Control+Shift+Enter');
				await question.getByRole('button', { name: 'Run' }).click();
				await question.waitFor({ state: 'detached' });
				for (
					let tries = 0;
					ask('select count(*) n from customers').n > 0;
					tries += 1
				) {
					if (tries > 20) throw new Error('nothing was deleted');

					await sleep(250);
				}
				expect(ask('select count(*) n from runs').n === 1, 'not once');
			},
		);

		await check('a row is changed in the grid, all or none', async () => {
			const bar = page.getByRole('group', { name: 'Changes to save' });
			const save = bar.getByRole('button', { exact: true, name: 'Save' });
			const cell = (at, column) =>
				grid.locator(`[data-row="${at}"][data-column="${column}"]`);

			await row(/^sales/u).dblclick();
			await grid.getByText('Person 1, Ñuñoa').waitFor();
			await cell(0, 1).dblclick();
			await page.keyboard.type("Person 1, it's «ñandú» 👩‍⚕️");
			await page.keyboard.press('Enter');
			await cell(1, 1).click({ button: 'right' });
			await page
				.getByRole('menuitem', { name: 'Delete the row' })
				.click();
			await page.getByRole('button', { name: 'Add a row' }).click();
			await page
				.getByRole('textbox', { name: /^New value of/u })
				.waitFor();
			await page.keyboard.type('999999');
			await page.keyboard.press('Enter');
			expect(
				ask('select note from sales where id = 2').note ===
					'Person 1, Ñuñoa',
				'it was written before it was saved',
			);
			await shot(page, 'edit');
			await save.click();
			await bar.waitFor({ state: 'detached' });
			expect(
				ask('select note from sales where id = 2').note ===
					"Person 1, it's «ñandú» 👩‍⚕️",
				'it is not what was written',
			);
			expect(
				ask(
					'select sum(id = 4) gone, sum(id = 999999 and note is null) added from sales',
				).added === 1 &&
					ask('select count(*) n from sales where id = 4').n === 0,
				'a row did not go or did not come',
			);
			await grid.getByText('«ñandú»').waitFor();

			// somebody else is quicker with the second of two
			await cell(0, 1).dblclick();
			await page.keyboard.type('mine');
			await page.keyboard.press('Enter');
			await page.keyboard.press('F2');
			await page.keyboard.type('mine too');
			await page.keyboard.press('Enter');
			ask("update sales set note = 'theirs' where id = 6 returning id");
			await save.click();
			await bar.getByText('Somebody changed that row').waitFor();
			await shot(page, 'edit-refused');
			expect(
				ask('select note from sales where id = 2').note !== 'mine' &&
					ask('select note from sales where id = 6').note ===
						'theirs',
				'a part of it was saved',
			);
			await bar.getByRole('button', { name: 'Discard' }).click();
			await bar.waitFor({ state: 'detached' });
			// as it was: what is taken out later is told against what came out before
			for (const sql of [
				"update sales set note = 'Person 1, Ñuñoa' where id = 2 returning id",
				"update sales set note = 'Person 3, ' where id = 6 returning id",
				"insert into sales values (4, 'Person 2, Ñuñoa') returning id",
				'delete from sales where id = 999999 returning id',
			])
				ask(sql);
		});

		await check(
			'a diagram with no drawing of its own is laid out',
			async () => {
				await openFile(page, 'order.bpmn');

				const diagram = page.getByRole('group', {
					name: /order\.bpmn/u,
				});

				await diagram
					.getByRole('button', { name: /Look at it/u })
					.waitFor();
				await shot(page, 'bpmn');
			},
		);

		await check('the version before a file is saved is kept', async () => {
			await openFile(page, 'notes.txt');
			await page
				.getByRole('button', { exact: true, name: 'Edit' })
				.click();
			await page.locator('.cm-content[contenteditable=true]').click();
			await page.keyboard.press('Control+a');
			await page.keyboard.insertText('the second text\n');
			await page.keyboard.press('Control+s');
			await sleep(1200);
			expect(
				readFileSync(join(folder, 'notes.txt'), 'utf8').includes(
					'second',
				),
				'it was not saved',
			);
			await page.keyboard.press('Control+Shift+P');
			await page
				.getByRole('combobox', { name: 'Search' })
				.fill('>Local history');
			await page.getByRole('option').first().waitFor();
			await page.keyboard.press('Enter');

			const board = page.getByRole('dialog');

			await board.getByRole('button', { name: /notes\.txt/u }).click();
			await board.getByText('the first text').first().waitFor();
			await shot(page, 'history');
			await board
				.getByRole('button', { name: 'Restore this version' })
				.click();
			await page.getByText(/notes\.txt restored/u).waitFor();
			expect(
				readFileSync(join(folder, 'notes.txt'), 'utf8') ===
					'the first text\n',
				'it was not put back',
			);
			await page.keyboard.press('Escape');
		});

		await check('the database is drawn, with its view and its trigger', async () => {
			await page
				.locator('[data-tab-id]', { hasText: 'customers' })
				.first()
				.click();
			await row(/^main/u).click({ button: 'right' });
			await page
				.getByRole('menuitem', { name: 'Draw it as a diagram' })
				.click();

			const box = (id) => page.locator(`svg [data-table="${id}"]`).first();

			for (const id of ['orders', 'customers', 'view:recent', 'trigger:told'])
				await box(id).waitFor();
			await box('trigger:told').getByText('after insert').waitFor();
			await sleep(600);
			await shot(page, 'drawn');
		});

		await check('nothing was refused nor failed on the way', () => {
			expect(problems.length === 0, problems.join(' / '));
		});

		// left in the editor for the next start, never run
		await page
			.locator('[data-tab-id]', { hasText: 'customers' })
			.first()
			.click();
		await editor.waitFor();
		await write("insert into runs values ('again')");
		await sleep(2500);

		await check('one is cut by closing the app', async () => {
			const job = await takeOut(page, 'cut.csv', async (form) => {
				await form
					.getByLabel('Rows per page')
					.selectOption({ label: '5,000' });
				await form
					.getByLabel('Rest between pages')
					.selectOption({ label: '1000 ms' });
			});

			await job.getByText(/[1-3]\d,000 rows|[1-3]\d,000 of/u).waitFor();
			await shot(page, 'going');
			expect(!existsSync(join(folder, 'cut.csv')), 'it has its name');
		});
	},
	{ args: [folder], configDir, keeps: true },
);

await withApp(
	undefined,
	async (page) => {
		const { editor } = parts(page);

		await check(
			'the one that was cut goes on, with no row twice',
			async () => {
				await page
					.getByRole('contentinfo')
					.getByRole('button', { name: 'Exports' })
					.click();

				const job = page
					.getByRole('dialog', { name: 'Exports' })
					.getByRole('listitem')
					.filter({ hasText: 'cut.csv' });

				await job.getByText(/Paused at [1-4]?\d,000 rows/u).waitFor();
				await shot(page, 'paused');
				await job.getByRole('button', { name: 'Resume' }).click();
				await job
					.getByRole('button', { name: 'Open the folder' })
					.waitFor();
				expect(
					textOf('cut.csv') === textOf('by-key.csv'),
					'it is not the same file',
				);
				expect(
					readdirSync(folder).every(
						(name) => !name.includes('.part'),
					),
					'something was left beside it',
				);
				await page.keyboard.press('Escape');
			},
		);

		await check(
			'a query comes back, and is not run by itself',
			async () => {
				await page
					.locator('[data-tab-id]', { hasText: 'customers' })
					.first()
					.click();
				await editor.waitFor();
				await sleep(1500);
				await shot(page, 'again');
				expect(
					(await editor.textContent()).includes('again'),
					await editor.textContent(),
				);
				expect(
					ask('select count(*) n from runs').n === 1,
					'it was run',
				);
			},
		);
	},
	{ configDir },
);
rmSync(folder, {
	force: true,
	maxRetries: 10,
	recursive: true,
	retryDelay: 400,
});

console.log(JSON.stringify({ results }, null, 2));
if (results.some(({ ok }) => !ok)) process.exit(1);
