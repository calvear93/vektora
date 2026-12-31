#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the designer of a
 * diagram: what is made with its bar, the pointer, its menus, its properties and the
 * keyboard is written in the text, and undone; a plain DBML that needs more offers a
 * `.vdbml`, and one goes out as a plain DBML. The core is imitated.
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/dbml-design-check.mjs [--shots <dir>]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startTerminal } from './start.lib.mjs';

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
const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});
const page = await browser.newPage({ viewport: { height: 1000, width: 2300 } });
const shot = (name) =>
	shots
		? page.screenshot({ path: join(shots, `design-${name}.png`) })
		: undefined;
const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		await shot(`failed-${results.length}`);
		results.push({
			error: String(error).split('\n').slice(0, 5).join(' / '),
			name,
			ok: false,
		});
	}
};
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

page.setDefaultTimeout(6000);
page.on('pageerror', (error) => problems.push(String(error)));

const item = (name) => page.getByRole('treeitem', { exact: true, name });
const box = (id) => page.locator(`svg [data-table="${id}"]`);
const column = (id, name) => box(id).locator(`[data-column="${name}"]`);
const bar = page.getByRole('toolbar', { name: 'Designer tools' });
const panel = page.locator('[data-design-panel]');
const undo = bar.getByRole('button', { name: 'Undo' });
const middleOf = async (what) => {
	const { height, width, x, y } = await what.boundingBox();

	return { x: x + width / 2, y: y + height / 2 };
};
const drag = async (from, to) => {
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, {
		steps: 4,
	});
	await page.mouse.move(to.x, to.y, { steps: 4 });
};
/** What the text says: the editor beside the drawing draws only what is in sight. */
const says = async (words, isThere = true) => {
	const find = async () =>
		(
			await page
				.locator('[data-code-viewer] .cm-content')
				.evaluate(
					(one) =>
						one.cmTile?.view?.state.doc.toString() ??
						one.cmView?.view?.state.doc.toString() ??
						'',
				)
		).includes(words);

	for (let turn = 0; turn < 30; turn += 1) {
		if ((await find()) === isThere) return;
		await page.waitForTimeout(100);
	}

	throw new Error(
		`the text ${isThere ? 'does not say' : 'still says'} ${words}`,
	);
};
const entry = async (name) => {
	await page
		.getByRole('menu')
		.last()
		.locator('[role^="menuitem"]')
		.filter({ hasText: new RegExp(`^${name}`, 'u') })
		.first()
		.click();
};

try {
	await page.goto(url);
	await startTerminal(page);
	await page.keyboard.press('Control+Shift+E');
	await item('docs').click();
	await item('ventas.vdbml').dblclick();
	await box('ventas.facturas').waitFor();
	await page.getByRole('radio', { name: 'Split' }).check();
	await page.locator('[data-code-viewer] .cm-content').waitFor();
	await page.waitForTimeout(500);

	if ((await panel.count()) === 0)
		await bar.getByRole('button', { name: 'Properties' }).click();
	await shot('open');

	await check(
		'what is chosen shows its properties, written on leaving',
		async () => {
			await box('procedure:ventas.cerrar_mes').click({
				position: { x: 60, y: 10 },
			});
			await panel.getByText('Procedure · only in .vdbml').waitFor();
			await panel
				.getByLabel('Note', { exact: true })
				.fill('Runs at night');
			await panel.getByLabel('Name', { exact: true }).click();
			await says("note: 'Runs at night'");
			await panel
				.getByLabel('Uses')
				.fill('ventas.facturas, ventas.clientes');
			await page.keyboard.press('Enter');
			await says('uses: [ventas.facturas, ventas.clientes]');
			await panel
				.getByRole('button', { exact: true, name: 'Green' })
				.click();
			await says('color: #1e8449');
			await shot('properties');
		},
	);

	await check('each thing goes back, and forward again', async () => {
		await undo.click();
		await says('color: #1e8449', false);
		await undo.click();
		await says('uses: [ventas.facturas]');
		await bar.getByRole('button', { name: 'Redo' }).click();
		await says('uses: [ventas.facturas, ventas.clientes]');
	});

	await check(
		'a table is added, and named over where it is drawn',
		async () => {
			await bar.getByRole('button', { name: 'Add: Table' }).click();
			await box('ventas.table').waitFor();
			await says('Table ventas.table {');
			await box('ventas.table').dblclick({ position: { x: 60, y: 8 } });
			await page.locator('foreignObject input').fill('pagos');
			await page.keyboard.press('Enter');
			await box('ventas.pagos').waitFor();
			await says('Table ventas.pagos {');
			await shot('added');
		},
	);

	await check('from a column to another, a relation', async () => {
		await box('ventas.pagos').click({
			button: 'right',
			position: { x: 60, y: 8 },
		});
		await entry('Add a column');
		await column('ventas.pagos', 'column').waitFor();
		await says('  column ');

		await column('ventas.pagos', 'column').hover();
		await drag(
			await middleOf(box('ventas.pagos').locator('[data-port="column"]')),
			await middleOf(column('ventas.clientes', 'id')),
		);
		await box('ventas.clientes').locator('[data-aimed]').waitFor();
		await shot('wire');
		await page.mouse.up();
		await says('ventas.pagos.column > ventas.clientes.id');
	});

	await check('a relation is chosen, and what it is, changed', async () => {
		await page.evaluate(() =>
			[...document.querySelectorAll('[data-ref]')]
				.find((one) =>
					one.dataset.ref.startsWith('ventas.pagos\ncolumn'),
				)
				.dispatchEvent(new MouseEvent('click', { bubbles: true })),
		);
		await panel.getByLabel('Cardinality').selectOption('1-1');
		await says('ventas.pagos.column - ventas.clientes.id');
		await panel.getByLabel('On delete').selectOption('cascade');
		await says('delete: cascade');
		await panel.getByLabel('Animate the flow').click();
		await says('animate: true');
		await page
			.locator('[data-flow="moving"][data-state="chosen"]')
			.waitFor();
	});

	await check('a column goes where it is let go', async () => {
		const to = await column('ventas.facturas', 'id').boundingBox();

		await drag(await middleOf(column('ventas.facturas', 'folio')), {
			x: to.x + 40,
			y: to.y + 2,
		});
		await page.mouse.up();
		await says(
			'Table ventas.facturas [tags: [facturacion]] {\n  folio varchar(20)',
		);
		await undo.click();
		await says(
			'Table ventas.facturas [tags: [facturacion]] {\n  id bigint',
		);
	});

	await check('the menu of a column changes it', async () => {
		await column('ventas.clientes', 'nombre').click({ button: 'right' });
		await shot('menu');
		await entry('Allow it to be empty');
		await says('  nombre varchar(120)\n');
		await column('ventas.clientes', 'nombre').click({ button: 'right' });
		await entry('Unique');
		await says('  nombre varchar(120) [unique]');
	});

	await check('several are chosen, put in line, and moved back', async () => {
		const pane = page.locator('[data-own-zoom]');

		await pane.focus();
		await page.keyboard.press('Escape');
		await box('ventas.clientes').click({ position: { x: 60, y: 8 } });
		await box('ventas.pagos').click({
			modifiers: ['Control'],
			position: { x: 60, y: 8 },
		});
		await panel.getByText('2 chosen').waitFor();
		await panel.getByRole('button', { name: 'Align to the top' }).click();

		const top = async (id) => Math.round((await box(id).boundingBox()).y);

		await page.waitForTimeout(200);
		expect(
			(await top('ventas.clientes')) === (await top('ventas.pagos')),
			'they are not in line',
		);
		await undo.click();
		await page.waitForTimeout(200);
		expect(
			(await top('ventas.clientes')) !== (await top('ventas.pagos')),
			'they did not go back',
		);
	});

	await check(
		'a rectangle chooses what it touches, and Delete takes it away',
		async () => {
			const own = await box('view:ventas.v_resumen_mes').boundingBox();

			await page.keyboard.down('Shift');
			await drag(
				{ x: own.x + own.width + 14, y: own.y + own.height + 8 },
				{ x: own.x + own.width - 20, y: own.y + own.height - 6 },
			);
			await shot('area');
			await page.mouse.up();
			await page.keyboard.up('Shift');
			await panel
				.getByRole('heading', { name: 'ventas.v_resumen_mes' })
				.waitFor();
			await page.locator('[data-own-zoom]').focus();
			await page.keyboard.press('Delete');
			await box('view:ventas.v_resumen_mes').waitFor({
				state: 'detached',
			});
			await says('View ventas.v_resumen_mes', false);
			await page.keyboard.press('Control+z');
			await box('view:ventas.v_resumen_mes').waitFor();
			await says('View ventas.v_resumen_mes');
		},
	);

	await check('a tag shows only what has it', async () => {
		await bar.getByRole('button', { name: 'maestro' }).click();
		await page
			.locator('[data-table="ventas.facturas"][data-dim]')
			.waitFor();
		expect(
			(await page
				.locator('[data-table="ventas.clientes"][data-dim]')
				.count()) === 0,
			'what has it is dim too',
		);
		await shot('tag');
		await bar.getByRole('button', { name: 'maestro' }).click();
	});

	await check(
		'it goes out as a plain DBML, saying what is lost',
		async () => {
			await bar
				.getByRole('button', { name: 'Export to plain DBML' })
				.click();

			const dialog = page.getByRole('dialog', {
				name: 'Export to plain DBML',
			});

			await dialog.getByText('What is new stays in comments').waitFor();
			await dialog
				.locator('pre')
				.getByText('// @vektora')
				.first()
				.waitFor();
			await shot('plain');
			await dialog
				.getByRole('radio', { name: 'Take out what is new' })
				.check();
			await dialog.getByText('This is lost: 3 elements').waitFor();
			await dialog
				.getByRole('button', { name: 'Open ventas.dbml' })
				.click();
			await says('Procedure', false);
			await says('Table ventas.pagos');
		},
	);

	await check(
		'a plain DBML that needs more offers a .vdbml, and stays',
		async () => {
			await item('schema.dbml').dblclick();
			await box('users').waitFor();
			await page.waitForTimeout(400);
			await bar.getByRole('button', { name: 'Add: Procedure' }).click();

			const ask = page.getByRole('alertdialog');

			await ask.getByText('This needs a .vdbml file').waitFor();
			await shot('vdbml');
			await ask
				.getByRole('button', { name: 'Make schema.vdbml' })
				.click();
			await box('procedure:procedure').waitFor();
			await box('users').waitFor();
			await item('schema.vdbml').waitFor();
		},
	);

	const give = (label, name, text) =>
		page
			.locator(`input[type="file"][aria-label="${label}"]`)
			.setInputFiles({
				buffer: Buffer.from(text),
				mimeType: 'text/plain',
				name,
			});

	await check(
		'a SQL brings only what is not here, and it is undone as one',
		async () => {
			const before = await page.locator('svg [data-table]').count();

			await give(
				'Bring from SQL…',
				'more.sql',
				`CREATE TABLE users (id int PRIMARY KEY);
				CREATE TABLE from_sql (id int PRIMARY KEY, user_id int REFERENCES users (id));
				CREATE VIEW seen AS SELECT 1;`,
			);
			await box('from_sql').waitFor();
			await box('view:seen').waitFor();
			await page
				.getByText('2 new elements, 1 was already here')
				.waitFor();
			await shot('import');
			await undo.click();
			await box('from_sql').waitFor({ state: 'detached' });
			expect(
				(await page.locator('svg [data-table]').count()) === before,
				'it is not as it was',
			);
		},
	);

	await check('two schemas are compared, and a box is found', async () => {
		const input = page.locator('input[type="file"][aria-label^="Bring"]');

		// the button asks for a file: what it chooses is of the other question
		const [chooser] = await Promise.all([
			page.waitForEvent('filechooser'),
			bar
				.getByRole('button', { name: 'Compare with another file' })
				.click(),
		]);

		await chooser.setFiles({
			buffer: Buffer.from(
				'CREATE TABLE users (id bigint PRIMARY KEY, gone text); CREATE TABLE only_there (id int);',
			),
			mimeType: 'text/plain',
			name: 'other.sql',
		});

		const dialog = page.getByRole('dialog', { name: 'Compare schemas' });

		await dialog.getByText('only_there').waitFor();
		await dialog.getByText('only in the other').first().waitFor();
		await dialog.locator('del').getByText('bigint').waitFor();
		await page.waitForTimeout(300);
		await shot('compare');
		await dialog.getByRole('button', { name: /^users/u }).click();
		await dialog.waitFor({ state: 'hidden' });
		await panel.getByRole('heading', { name: 'users' }).waitFor();
		expect((await input.count()) === 0, 'it asks for the wrong thing');
	});

	await check('what a script makes is drawn beside it', async () => {
		await page
			.getByRole('button', { name: 'Take the diagram out' })
			.click();
		await entry('.*PostgreSQL');
		await page
			.getByRole('button', { name: 'Draw what it makes as a diagram' })
			.click();
		await box('users').waitFor();
		await says('Table users');
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
