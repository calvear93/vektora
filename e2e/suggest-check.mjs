#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the lists of what
 * fits out of the terminal: an `@` in the fields an agent reads, and what the editors of
 * code and of queries offer. The core is imitated.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/suggest-check.mjs [--shots <dir>]
 */
import { checks } from './check.lib.mjs';
import { startAgent, startTerminal } from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const mentions = page.locator('[data-mentions] [role="listbox"]');
	const editorList = page.locator('.cm-tooltip-autocomplete');

	await startTerminal(page);
	await startAgent(page);

	const field = page.locator('textarea[data-takes-files]:not([data-own-offers])').last();

	await check('an @ in a field that an agent reads offers what can be named', async () => {
		await page
			.locator('[data-open] [data-view="agents"]')
			.getByRole('button', { exact: true, name: 'New' })
			.click();
		await field.waitFor();
		await field.fill('');
		await field.pressSequentially('look at @', { delay: 20 });
		await mentions.waitFor();
		await page.waitForTimeout(400);
		await shot('mentions');

		const kinds = await mentions
			.locator('[data-kind]')
			.evaluateAll((all) => [...new Set(all.map((one) => one.dataset.kind))]);

		// the folder of the harness of the preview has no files
		expect(
			kinds.includes('branch') && kinds.includes('terminal'),
			`it offers ${kinds}`,
		);
	});

	await check('it is in the window, by what is written', async () => {
		const [list, box, size] = await Promise.all([
			page.locator('[data-mentions] [data-suggest]').boundingBox(),
			field.boundingBox(),
			page.evaluate(() => [innerWidth, innerHeight]),
		]);

		expect(
			list.x >= 0 &&
				list.y >= 0 &&
				list.x + list.width <= size[0] &&
				list.y + list.height <= size[1],
			`it is at ${JSON.stringify(list)}`,
		);
		expect(
			list.y < box.y + box.height + 40 && list.y + list.height > box.y - 40,
			`${JSON.stringify(list)} is far from ${JSON.stringify(box)}`,
		);
	});

	await check('Escape leaves only the list, and Enter writes the one chosen', async () => {
		await page.keyboard.press('Escape');
		expect((await mentions.count()) === 0, 'it is still there');
		expect(await field.isVisible(), 'the field is gone');
		await field.press('End');
		await field.pressSequentially(' and @', { delay: 20 });
		await mentions.waitFor();
		await page.waitForTimeout(300);
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Enter');
		await page.waitForTimeout(150);

		const text = await field.inputValue();

		expect(/and [^@]+ $/u.test(text), `it wrote «${text}»`);
		expect(await field.isVisible(), 'Enter sent it');
		await page.keyboard.press('Control+z');
		expect((await field.inputValue()).endsWith('and @'), 'it is not undone');
		await field.fill('');
	});

	await check('a query offers the tables and the columns, with their type', async () => {
		const row = (name) => page.getByRole('treeitem', { name });

		await page.keyboard.press('Escape');
		await page.keyboard.press('Control+Shift+X');
		await row(/^Shop localhost/).click();
		await row(/^orders/).dblclick();

		const editor = page.locator('[data-query-editor] .cm-content, .cm-content').first();

		await page.getByRole('grid').first().waitFor();
		await editor.click();
		await page.keyboard.press('Control+a');
		await page.keyboard.type('SELECT * FROM ord', { delay: 20 });
		await editorList.waitFor();
		await page.waitForTimeout(300);
		await shot('query');
		expect(
			(await editorList.locator('[data-kind="table"]').count()) > 0,
			await editorList.textContent(),
		);
		await page.keyboard.press('Escape');
		await page.keyboard.press('Control+a');
		await page.keyboard.type('SELECT * FROM orders o JOIN ', { delay: 20 });
		await page.keyboard.press('Control+Space');
		await editorList.locator('[data-kind="join"]').first().waitFor();
		await page.waitForTimeout(300);
		await shot('join');
		await page.keyboard.press('Tab');
		await page.waitForTimeout(150);
		expect(
			/JOIN "?customers"? c ON c\.id = o\.customer_id/u.test(
				await editor.textContent(),
			),
			await editor.textContent(),
		);
		await page.keyboard.type(' WHERE o.', { delay: 20 });
		await editorList.locator('[data-kind="key"]').first().waitFor();
		// it takes no key at once, so that none is taken by mistake
		await page.waitForTimeout(200);
		await page.keyboard.press('ArrowDown');
		await page.waitForTimeout(400);
		await shot('columns');
		expect(
			(await page.locator('.cm-suggest-panel').textContent()).includes(
				'customers.id',
			),
			'the panel does not tell the key',
		);
	});
});
