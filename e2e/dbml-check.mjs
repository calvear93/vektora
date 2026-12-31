#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the diagram of a DBML
 * file: its groups and notes, a table that is dragged and folded, where the tables are
 * kept beside the file, what is looked for, the card of a column, and the SQL it is
 * taken out as. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/dbml-check.mjs [--shots <dir>]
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
const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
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

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

try {
	const page = await browser.newPage({
		viewport: { height: 780, width: 1240 },
	});

	page.on('pageerror', (error) => problems.push(String(error)));
	await page.goto(url);
	await startTerminal(page);

	const item = (name) => page.getByRole('treeitem', { exact: true, name });
	const diagram = page.getByLabel('Preview of schema.dbml');
	const table = (id) => diagram.locator(`[data-table="${id}"]`);

	await page.keyboard.press('Control+Shift+E');
	await item('docs').click();
	await item('schema.dbml').dblclick();
	await table('sessions').waitFor();

	await check(
		'groups, notes and the marks of a column are drawn',
		async () => {
			await diagram.locator('[data-group="people"]').waitFor();
			await table('note:todo')
				.getByText('Sessions are kept for ninety')
				.waitFor();
			await table('users')
				.locator('[data-column="id"]')
				.getByText('AI')
				.waitFor();
			expect(
				(await diagram.locator('[data-foot]').count()) === 2,
				'the ends of the relation are not drawn',
			);
			if (shots)
				await page.screenshot({
					path: join(shots, 'dbml-diagram.png'),
				});
		},
	);

	await check(
		'a table goes where it is dragged, and that is kept beside the file',
		async () => {
			const before = await table('users').boundingBox();

			await page.mouse.move(before.x + 40, before.y + 12);
			await page.mouse.down();
			await page.mouse.move(before.x + 140, before.y + 172, { steps: 6 });
			await page.mouse.up();

			const after = await table('users').boundingBox();

			// once it is left, all of the diagram is on show again: it is elsewhere, not
			// that far
			expect(
				after.x - before.x > 40 && after.y - before.y > 40,
				`it went ${after.x - before.x}, ${after.y - before.y}`,
			);
			await item('schema.dbml.layout.json').waitFor();
		},
	);

	await check(
		'a table folds to its head, and its relation stays',
		async () => {
			await page.getByRole('button', { name: 'Fold sessions' }).click();
			expect(
				(await table('sessions').locator('[data-column]').count()) ===
					0,
				'its columns are still drawn',
			);
			expect(
				(await diagram.locator('path[class*="curve"]').count()) === 1,
				'the relation is gone',
			);
			await page.getByRole('button', { name: 'Unfold sessions' }).click();
			await table('sessions')
				.locator('[data-column="user_id"]')
				.waitFor();
		},
	);

	await check(
		'what the pointer is on is said whole, and what is looked for is marked',
		async () => {
			await table('sessions')
				.locator('[data-column="started_at"]')
				.hover();

			const card = page.locator('[data-dbml-card]');

			await card.getByText('sessions.started_at').waitFor();
			await card.getByText('`now()`').waitFor();
			await page
				.getByRole('searchbox', { name: 'Find a table or a column' })
				.fill('email');
			await table('users')
				.locator('[data-column="email"][data-found]')
				.waitFor();
			await page.getByText('1 of 1').waitFor();
			if (shots)
				await page.screenshot({ path: join(shots, 'dbml-found.png') });
		},
	);

	await check(
		'put back in order, the tables are where the diagram places them',
		async () => {
			const moved = await table('users').boundingBox();

			await page
				.getByRole('button', { name: 'Tidy up' })
				.click();
			await page.waitForTimeout(400);

			const back = await table('users').boundingBox();

			expect(back.y < moved.y, 'it did not go back');
		},
	);

	await check(
		'the map says what is on show, and a press on it goes there',
		async () => {
			const map = page.getByRole('img', { name: 'Map of the diagram' });

			expect((await map.count()) === 0, 'it is there with all on show');

			for (let step = 0; step < 6; step += 1)
				await page.getByRole('button', { name: 'Zoom in' }).click();

			await map.waitFor();

			const before = await table('users').boundingBox();
			const { height, width } = await map.boundingBox();

			await map.click({ position: { x: width - 12, y: height - 12 } });

			const after = await table('users').boundingBox();

			expect(after.x < before.x, 'the drawing did not move');
			if (shots)
				await page.screenshot({ path: join(shots, 'dbml-map.png') });
			await page.getByRole('button', { name: 'Show all of it' }).click();
		},
	);

	await check(
		'it is saved as a file, as an image and as the drawing',
		async () => {
			for (const name of ['Save as SVG…', 'Save as image…']) {
				await page
					.getByRole('button', { name: 'Take the diagram out' })
					.click();
				await page.getByRole('menuitem', { name }).click();
				await page.getByText('Saved', { exact: true }).last().waitFor();
			}
		},
	);

	await check(
		'the table of the cursor is pointed out, and what is wrong is marked on its line',
		async () => {
			await page.getByRole('radio', { name: 'Split' }).check();

			const editor = page.locator('[data-code-viewer] .cm-content');

			await editor.getByText('started_at').click();
			await page
				.locator('[data-table="sessions"][data-written]')
				.waitFor();
			await page
				.locator('[data-column="started_at"][data-written]')
				.waitFor();
			if (shots)
				await page.screenshot({ path: join(shots, 'dbml-both.png') });
			await page
				.getByRole('button', { exact: true, name: 'Edit' })
				.click();
			await editor.getByText('started_at').click();
			await page.keyboard.press('End');
			await page.keyboard.press('Enter');
			await page.keyboard.type('owner int [ref: > us');
			await page
				.locator('.cm-tooltip-autocomplete')
				.getByText('users', { exact: true })
				.waitFor();
			if (shots)
				await page.screenshot({ path: join(shots, 'dbml-words.png') });
			await page.keyboard.press('Escape');
			await page.locator('.cm-lintRange-error').first().waitFor();
			await page.locator('.cm-lint-marker-error').first().waitFor();
			if (shots)
				await page.screenshot({ path: join(shots, 'dbml-wrong.png') });
		},
	);

	await check(
		'it is taken out as the SQL that creates its tables',
		async () => {
			await page
				.getByRole('button', { name: 'Take the diagram out' })
				.click();
			await page
				.getByRole('menu')
				.last()
				.getByText('SQL for PostgreSQL')
				.click();
			await page.getByText('CREATE TABLE "users" (').waitFor();
			await page
				.getByText(
					'ALTER TABLE "sessions" ADD FOREIGN KEY ("user_id") REFERENCES "users" ("id");',
				)
				.waitFor();
		},
	);
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
