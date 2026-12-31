#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that how code looks
 * is set once for every editor: the one of a file, the two sides of a change and the
 * queries, and that a text is put in order when it is saved, by what was asked for.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/editor-look-check.mjs [--shots <dir>]
 */
import { checks } from './check.lib.mjs';
import {
	goToSetting,
	leaveSettings,
	showFiles,
	startTerminal,
} from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const settings = page.getByRole('dialog', { name: 'Settings' });
	const preview = settings.locator('[data-editor-preview] .cm-editor');
	const open = async (place = 'editor/type') => {
		await page
			.getByRole('button', { exact: true, name: 'Settings' })
			.click();
		await goToSetting(settings, place);
	};
	const close = async () => {
		if (!(await settings.isVisible())) return;
		await leaveSettings(page);
	};
	const measure = async (name, value) => {
		const field = settings.getByRole('spinbutton', { exact: true, name });

		await field.fill(String(value));
		await field.press('Tab');
	};
	const pick = (group, name) =>
		settings
			.getByRole('radiogroup', { name: group })
			.getByRole('radio', { name })
			.check({ force: true });
	/** What an editor is drawn with, and how far its lines are from one another. */
	const look = (editor) =>
		editor.evaluate((element) => {
			const lines = [...element.querySelectorAll('.cm-line')];
			const {
				fontFamily,
				fontSize,
				fontVariantLigatures,
				letterSpacing,
			} = getComputedStyle(lines[0]);

			return {
				fontFamily,
				letterSpacing,
				ligatures: fontVariantLigatures,
				line: lines[0].getBoundingClientRect().height,
				size: Number.parseFloat(fontSize),
			};
		});
	const near = (one, other) => Math.abs(one - other) < 0.6;
	const text = (editor) =>
		editor
			.locator('.cm-line')
			.evaluateAll((lines) => lines.map((line) => line.textContent));
	const file = page.locator('[data-code-viewer] .cm-editor').first();

	await startTerminal(page);
	await showFiles(page);
	for (const name of ['src', 'api', 'routes.ts'])
		await page.getByRole('treeitem', { exact: true, name }).click();
	await file.waitFor();

	await check('to begin with, code is as it always was', async () => {
		const { line, size } = await look(file);

		expect(near(size, 14.85) && near(line, 23.76), `${size}, ${line}`);
	});

	await check('what is set is seen at once in the preview', async () => {
		await open();
		await preview.waitFor();
		await shot('settings');
		await measure('Size of the code', 16);
		await measure('Height of the lines', 2.5);
		await measure('Space between letters', 1);

		const now = await look(preview);

		expect(now.size === 16 && near(now.line, 40), JSON.stringify(now));
		expect(now.letterSpacing === '1px', now.letterSpacing);
		await shot('settings-large');
	});

	await check('the cursor has its shape, where it is', async () => {
		await goToSetting(settings, 'editor/view');
		await pick('Shape', 'Block');
		await preview.locator('.cm-line').nth(4).click();

		const { cursor, letter, width } = await preview.evaluate((element) => {
			const box = element
				.querySelector('.cm-cursor')
				.getBoundingClientRect();

			return {
				cursor: box.left,
				letter: element.ownerDocument
					.getSelection()
					.getRangeAt(0)
					.getBoundingClientRect().left,
				width: box.width,
			};
		});

		expect(width > 7, `it is ${width} wide`);
		expect(Math.abs(cursor - letter) < 1.5, `${cursor} and ${letter}`);
		await pick('How it blinks', 'Stays');
		await preview.locator('.cm-line').nth(4).click();
		expect(
			(await preview
				.locator('.cm-cursorLayer')
				.evaluate(
					(layer) => getComputedStyle(layer).animationIterationCount,
				)) === '0',
			'it blinks',
		);
		await shot('settings-cursor');
		await pick('Shape', 'Bar');
	});

	await check('a broken line goes on under its start', async () => {
		await settings.getByRole('switch', { name: 'Break long' }).check();
		await pick('Where a broken line goes on', 'Under its start');

		const lefts = await preview
			.locator('.cm-line')
			.filter({ hasText: /HELLO/u })
			.evaluate((line) => {
				const range = document.createRange();
				const rows = new Map();
				const walker = document.createTreeWalker(line, 4);

				for (
					let node = walker.nextNode();
					node;
					node = walker.nextNode()
				)
					for (let at = 0; at < node.length; at += 1) {
						if (!node.data[at].trim()) continue;
						range.setStart(node, at);
						range.setEnd(node, at + 1);

						const { left, top } = range.getBoundingClientRect();
						const row = Math.round(top / 20);

						rows.set(row, Math.min(rows.get(row) ?? left, left));
					}

				return [...rows.values()];
			});

		expect(lefts.length > 1, 'the line is not broken');
		expect(
			lefts.every((left) => Math.abs(left - lefts[0]) < 3),
			lefts.join(),
		);
		await shot('settings-wrap');
		await settings.getByRole('switch', { name: 'Break long' }).uncheck();
		await close();
	});

	await check('the file that was open is the same way', async () => {
		const now = await look(file);

		expect(near(now.size, 17.6) && near(now.line, 44), JSON.stringify(now));

		// its numbers stay beside their lines
		const far = await file.evaluate((element) => {
			const lines = [...element.querySelectorAll('.cm-line')];
			const numbers = [
				...element.querySelectorAll(
					'.cm-lineNumbers .cm-gutterElement',
				),
			].filter((one) => one.offsetHeight > 0);

			return Math.max(
				...lines.map((line, index) =>
					Math.abs(
						line.getBoundingClientRect().top -
							numbers[index].getBoundingClientRect().top,
					),
				),
			);
		});

		expect(far < 1, `a number is ${far} away from its line`);
		await shot('file');
	});

	await check('the two sides of a change stay across', async () => {
		await page.keyboard.press('Control+Shift+G');
		await page
			.getByRole('region', { name: 'Changes' })
			.locator('button[title^="src/api/routes.ts: "]')
			.click();

		const viewer = page.locator('[data-diff-viewer]');
		const side = (name) => viewer.getByRole('textbox', { name });
		const top = async (editor, said) =>
			(
				await editor
					.locator('.cm-line')
					.filter({ hasText: said })
					.first()
					.boundingBox()
			).y;

		for (const [height, tall] of [
			[2.5, 44],
			[1.2, 21.12],
		]) {
			await open();
			await measure('Height of the lines', height);
			await close();
			await page.waitForTimeout(400);

			const now = await look(viewer.locator('.cm-editor').last());

			expect(near(now.line, tall), `${height}: ${now.line}`);
			for (const said of ["'/health'", "'/sessions'", '];']) {
				const before = await top(side(/^Before: /u), said);
				const after = await top(side(/^After: /u), said);

				expect(
					Math.abs(before - after) < 1,
					`${said} is not across at ${height}: ${before}, ${after}`,
				);
			}
			await shot(`diff-${tall}`);
		}
	});

	await check('the queries are written the same way', async () => {
		await page.keyboard.press('Control+Shift+X');
		await page
			.getByRole('tree', { name: 'Databases' })
			.getByRole('treeitem', { name: /^Shop localhost/u })
			.click();
		await page.getByRole('treeitem', { name: /^orders/u }).dblclick();

		const query = page.locator('[data-query-editor] .cm-editor');

		await query.waitFor();

		const now = await look(query);

		expect(near(now.size, 17.6) && near(now.line, 21.12), JSON.stringify(now));
	});

	await check('the look of the start comes back', async () => {
		await open();
		await settings
			.getByRole('button', { name: 'Look of the start' })
			.click();
		await page.waitForTimeout(200);

		const now = await look(preview);

		expect(now.size === 13.5 && near(now.line, 21.6), JSON.stringify(now));
	});

	await check('a file is put in order when it is saved', async () => {
		await goToSetting(settings, 'editor/saving');
		for (const name of [
			'Take the spaces at the end',
			'Take the empty lines',
			'End with a line break',
		])
			await settings.getByRole('switch', { name }).check();
		await close();
		await page.keyboard.press('Control+Shift+E');
		await page
			.getByRole('treeitem', { exact: true, name: 'routes.ts' })
			.click();
		await page.getByRole('button', { exact: true, name: 'Edit' }).click();
		await file.locator('.cm-line').first().click();
		await page.keyboard.press('End');
		await page.keyboard.type('   ');
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('End');
		await page.keyboard.type('  ');
		await page.keyboard.press('Control+s');
		await page.waitForTimeout(300);

		const [first, second] = await text(file);

		expect(!first.endsWith(' '), 'the spaces are still there');
		expect(second.endsWith('  '), 'the line of the cursor was changed');
		// one step back, and what was taken is there again
		await page.keyboard.press('Control+z');
		expect((await text(file))[0].endsWith('   '), 'it cannot be undone');
	});

	await check(
		'colours and words of the comments are marked when asked',
		async () => {
			await open('editor/aids');
			expect(
				(await preview.locator('.cm-swatch, .cm-anchor').count()) === 0,
				'they are marked before being asked for',
			);
			for (const name of [
				'Samples of the colours',
				'Words of the comments',
			])
				await settings.getByRole('switch', { name }).check();
			await preview.locator('.cm-swatch').waitFor();
			expect(
				(await preview.locator('.cm-anchor').innerText()) === 'TODO',
				'the word of the comment is not marked',
			);
			await settings
				.getByRole('switch', { name: 'Words of the comments' })
				.scrollIntoViewIfNeeded();
			await shot('settings-marks');
			await close();
		},
	);

	/** Leaves the file with a text, and the cursor at its start. */
	const write = async (said) => {
		await file.locator('.cm-line').first().click();
		await page.keyboard.press('Control+a');
		await page.keyboard.insertText(said);
		await page.keyboard.press('Control+Home');
	};
	const all = async () => (await text(file)).join('\n');
	const item = (name) => page.getByRole('menuitem', { name });
	const palette = async (name) => {
		await page.keyboard.press('Control+Shift+K');
		await page.keyboard.insertText(name);
		await page.getByRole('option', { name }).first().click();
	};

	await check('the right click has what an editor does', async () => {
		await write("const colour = '#4f7cff';\n// FIXME: say it better\n");
		await file.locator('.cm-line').first().getByText('colour').dblclick();
		await file
			.locator('.cm-line')
			.first()
			.getByText('colour')
			.click({ button: 'right' });
		await item('Paste').waitFor();
		await item('Surround with').hover();
		await item('Brackets').waitFor();
		await page.waitForTimeout(300);
		await shot('menu');
		expect(
			(await page
				.getByRole('menuitemcheckbox', { name: 'Who wrote each line' })
				.count()) +
				(await item('Who wrote each line').count()) >
				0,
			'the authors cannot be asked for',
		);
		await item('Brackets').click();
		expect(
			(await all()).startsWith('const [colour] = '),
			`it says ${await all()}`,
		);

		// the word is still chosen, and the keyboard is in the editor
		await page.keyboard.insertText('tone');
		expect((await all()).startsWith('const [tone]'), await all());

		await file.locator('.cm-line').first().click({ button: 'right' });
		await item('Go to a mark of the comments').hover();
		await item('FIXME say it better').click();
		await page.keyboard.insertText('NOTE');
		expect((await all()).includes('// NOTE: say'), await all());
	});

	await check('what is copied from the menu is what is pasted', async () => {
		await page
			.context()
			.grantPermissions(['clipboard-read', 'clipboard-write']);
		await write('one two\n');
		await file
			.locator('.cm-line')
			.first()
			.dblclick({ position: { x: 20, y: 8 } });

		const chosen = await page.evaluate(() => String(getSelection()));

		await file
			.locator('.cm-line')
			.first()
			.click({ button: 'right', position: { x: 20, y: 8 } });
		await item('Cut').click();
		expect(!(await all()).includes(chosen), `«${chosen}» is still there`);
		await page.keyboard.press('Control+End');
		await file.locator('.cm-line').last().click({ button: 'right' });
		await item('Paste').click();
		await page.waitForTimeout(100);
		expect((await all()).endsWith(chosen), `it says ${await all()}`);
	});

	await check('the palette acts on the file that was in use', async () => {
		await write('if (a) go();');
		await palette('Surround with');
		await item('if block').waitFor();
		await shot('palette-surround');
		await item('if block').click();
		expect(
			(await all()) === 'if (condition) {\n  if (a) go();\n}',
			`it says ${JSON.stringify(await all())}`,
		);
		await palette('Go to a mark of the comments');
		await page
			.getByText('The comments of this file have no marks')
			.waitFor();
	});

	await check(
		'Ctrl+D writes the line again, and Ctrl+Alt+D adds the next',
		async () => {
			await write('one one');
			await page.keyboard.press('Control+d');
			expect((await all()) === 'one one\none one', await all());
			await page.keyboard.press('Control+Home');
			await page.keyboard.press('Control+Alt+d');
			await page.keyboard.press('Control+Alt+d');
			await page.keyboard.insertText('two');
			expect((await all()) === 'two two\none one', await all());
		},
	);

	await check('the keys of a JSON are put in order', async () => {
		await page
			.getByRole('treeitem', { exact: true, name: 'package.json' })
			.click();
		await page.getByRole('button', { exact: true, name: 'Edit' }).click();
		await write('{ "b": 1.0, "a": { "d": 1, "c": 2 } }');
		await palette('Sort the JSON keys');
		await page.waitForTimeout(100);
		expect(
			(await all()) === '{ "a": { "c": 2, "d": 1 }, "b": 1.0 }',
			await all(),
		);
		await write('{ "b": 1, /* why */ "a": 2 }');
		await palette('Sort the JSON keys');
		await page.getByText('It is not valid JSON').waitFor();
		await shot('sort-failed');
	});

	await check('the sides of a conflict stay across too', async () => {
		await open();
		await measure('Height of the lines', 2.5);
		await close();
		await page.keyboard.press('Control+Shift+G');

		const git = page.getByRole('region', { name: 'Git' });
		const viewer = page.locator('[data-merge-viewer]');

		// with room for the three beside one another
		await page.setViewportSize({ height: 860, width: 1800 });
		await git
			.getByRole('button', { exact: true, name: 'Branch: main' })
			.click();
		await page
			.getByRole('dialog', { name: 'Branches' })
			.getByRole('button', { name: 'Actions of feature/users' })
			.press('Enter');
		await page.getByRole('menuitem', { name: 'Merge into main' }).click();
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: 'Merge' })
			.click();
		await git
			.getByRole('button', { name: 'Settle the conflict' })
			.first()
			.click();
		await viewer.waitFor();
		await page.waitForTimeout(400);

		// a line that the three have, in sight in all of them
		const far = await viewer.evaluate((element) => {
			const sides = [...element.querySelectorAll('.cm-editor')].map(
				(editor) =>
					new Map(
						[...editor.querySelectorAll('.cm-line')].map((line) => [
							line.textContent,
							line.getBoundingClientRect().top,
						]),
					),
			);
			const shared = [...sides[0].keys()].filter(
				(said) =>
					said.length > 12 && sides.every((side) => side.has(said)),
			);

			return shared.map((said) => {
				const tops = sides.map((side) => side.get(said));

				return Math.max(...tops) - Math.min(...tops);
			});
		});

		expect(
			far.length > 0 && far.every((distance) => distance < 1),
			`they are ${far.join()} apart`,
		);
		await shot('merge');
	});
});
