#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what writes a text in
 * another way (capitals, no accents, in order): from the search and from the menu of an
 * editor, with several cursors, in a file, in a query, and with a shortcut of one's own.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/text-tools-check.mjs [--shots <dir>]
 */
import { checks } from './check.lib.mjs';
import {
	goToSetting,
	leaveSettings,
	showFiles,
	startTerminal,
} from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const file = page.locator('[data-code-viewer] .cm-editor').first();
	const query = page.locator('[data-query-editor] .cm-editor');
	const item = (name) => page.getByRole('menuitem', { exact: true, name });
	const all = async (editor = file) =>
		(await editor.locator('.cm-line').allTextContents()).join('\n');
	const says = async (wanted, editor = file) => {
		const now = await all(editor);

		expect(now === wanted, `it says ${JSON.stringify(now)}`);
	};
	const write = async (text, editor = file) => {
		await editor.locator('.cm-content').click();
		await page.keyboard.press('Control+a');
		await page.keyboard.press('Delete');
		await page.keyboard.insertText(text);
	};
	const find = async (text) => {
		await page.keyboard.press('Control+Shift+K');
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
	};
	const palette = async (name) => {
		await find(name);
		await page.getByRole('option', { name }).first().waitFor();
		await page.keyboard.press('Enter');
	};
	const menu = async (editor, family, name) => {
		await editor
			.locator('.cm-line')
			.first()
			.click({ button: 'right', position: { x: 20, y: 8 } });
		await item('Text').hover();
		await item(family).hover();
		await item(name).waitFor();
		await shot(`menu-${family.toLowerCase().replaceAll(' ', '-')}`);
		await item(name).click();
	};

	await startTerminal(page);
	await showFiles(page);
	for (const name of ['src', 'api', 'routes.ts'])
		await page.getByRole('treeitem', { exact: true, name }).click();
	await file.waitFor();

	await check('a file that is only read has none of them', async () => {
		await file.locator('.cm-line').first().click({ button: 'right' });
		await page.getByRole('menuitem', { name: /^Copy/u }).waitFor();
		expect((await item('Text').count()) === 0, 'its menu has them');
		await page.keyboard.press('Escape');
		await page.getByRole('button', { exact: true, name: 'Edit' }).click();
	});

	await check(
		'the search changes what is chosen, undone at once',
		async () => {
			await write("Ñandú d'Ávila");
			await page.keyboard.press('Control+a');
			await palette('Normalize: no accents');
			await says('Nandu dAvila');
			await page.keyboard.press('Control+z');
			await says("Ñandú d'Ávila");
		},
	);

	await check('the search lists them under Text', async () => {
		await find('pascal');
		await page.getByRole('option', { name: /PascalCase/u }).waitFor();
		await shot('search');
		await page.keyboard.press('Escape');
	});

	await check('every cursor has its word changed', async () => {
		await write('uno uno');
		await page.keyboard.press('Control+Home');
		await page.keyboard.press('Control+Alt+d');
		await page.keyboard.press('Control+Alt+d');
		await palette('UPPER CASE');
		await says('UNO UNO');
		// the two of them are still chosen
		await page.keyboard.insertText('x');
		await says('x x');
	});

	await check('the menu does it to the word under the pointer', async () => {
		await write('fechaDeNacimiento final');
		await menu(file, 'Case and names', 'snake_case');
		await says('fecha_de_nacimiento final');
	});

	await check('the lines are put in order', async () => {
		await write('b10\nb2\na');
		await menu(file, 'Lines', 'Sort the lines');
		await says('a\nb2\nb10');
	});

	await check('what is not of the format is told, and stays', async () => {
		await write('100%');
		await menu(file, 'Convert', 'From URL text');
		await page.getByText('cannot be read that way').waitFor();
		await says('100%');
	});

	await check('a shortcut of one’s own does it', async () => {
		await page
			.getByRole('button', { exact: true, name: 'Settings' })
			.click();

		const settings = page.getByRole('dialog', { name: 'Settings' });

		await goToSetting(settings, 'keyboard/transform');
		await settings.getByRole('button', { name: /^UPPER CASE:/u }).click();
		await page.keyboard.press('Control+Alt+u');
		await shot('shortcuts');
		await leaveSettings(page);
		await write('hola');
		await page.keyboard.press('Control+Alt+u');
		await says('HOLA');
	});

	await check('a query has them too', async () => {
		await page.keyboard.press('Control+Shift+X');

		const tree = page.getByRole('tree', { name: 'Databases' });

		await tree.getByRole('treeitem', { name: /^Shop localhost/ }).click();
		await tree.getByRole('treeitem', { name: /^orders/ }).dblclick();
		await query.waitFor();
		await write('SELECT 1', query);
		await menu(query, 'Case and names', 'lower case');
		await says('select 1', query);
		await page.keyboard.press('Control+a');
		await palette('Title Case');
		await says('Select 1', query);
	});
});
