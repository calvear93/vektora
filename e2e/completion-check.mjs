#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what a terminal
 * suggests while a line is written: the list and the grey text come on, and its settings turn
 * off each by itself; Tab goes over the folders; the keys do what they say, and nothing goes out of
 * the terminal. The core is imitated (src/app/ipc/completion.demo.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/completion-check.mjs [--shots <dir>]
 */
import { checks } from './check.lib.mjs';
import { startTerminal } from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const list = page.locator('[data-completions] [role="listbox"]');
	const names = () =>
		list
			.getByRole('option')
			.evaluateAll((all) =>
				all.map((one) => one.querySelector('[class*="name"]').textContent),
			);
	const ghost = page.locator('[data-completion-ghost]');
	const typed = () =>
		page.evaluate(() => (globalThis.__vektoraTyped ?? []).join(''));
	const screen = () =>
		page.evaluate(() =>
			Object.values(globalThis.__vektoraTerminals()).join('\n'),
		);
	const last = async () => (await screen()).split('\n').at(-1);
	const type = (text) => page.keyboard.type(text, { delay: 20 });
	const line = async (text) => {
		await page.keyboard.press('Control+C');
		await type(text);
	};
	const terminal = () =>
		page.locator('[data-active] .xterm-helper-textarea').first().focus();
	const settings = async () => {
		await page.keyboard.press('Control+,');
		const dialog = page.getByRole('dialog');

		await dialog.waitFor();
		await dialog
			.getByRole('searchbox')
			.or(dialog.getByRole('textbox'))
			.first()
			.fill('autocomplet');
		await dialog
			.getByText(/Suggest while I type in the terminal|Sugerir mientras escribo/u)
			.first()
			.click();

		return dialog;
	};
	const turn = async (name, isOn) => {
		const dialog = await settings();
		const row = dialog.getByRole('switch', { name }).first();

		await row.waitFor();
		if ((await row.isChecked()) !== isOn) await row.click();
		await page.waitForTimeout(150);
		await shot(`settings-${String(name.source).slice(0, 12).replaceAll(/\W/gu, '')}-${isOn}`);
		await dialog.getByRole('button', { name: /^(?:Apply|Aplicar)$/u }).click();
		await page.waitForTimeout(200);
		for (let at = 0; at < 3 && (await dialog.isVisible()); at++) {
			await page.keyboard.press('Escape');
			await page.waitForTimeout(200);
		}
		await terminal();
	};
	const LIST = /List beside the cursor|Lista junto al cursor/u;
	const GHOST = /Grey text in the line|Texto gris en la línea/u;

	await startTerminal(page);
	await page.locator('.xterm-helper-textarea').first().waitFor();
	await terminal();

	await check('it is turned off in the settings, and comes on', async () => {
		await turn(/Suggest while I type|Sugerir mientras escribo/u, false);
		await line('git sw');
		await page.waitForTimeout(300);
		expect((await list.count()) === 0, 'something was suggested');
		await turn(/Suggest while I type|Sugerir mientras escribo/u, true);
		await line('git sw');
		await list.waitFor();
		expect((await names())[0] === 'switch', `it offers ${await names()}`);
		expect(
			(await list.locator('b').first().textContent()) === 'sw',
			'what was written is not told apart',
		);
		await shot('list');
	});

	await check('Tab writes it, and the branches come next', async () => {
		await page.keyboard.press('Tab');
		await page.waitForFunction(() =>
			document
				.querySelector('[data-completions] [role="listbox"]')
				?.textContent.includes('feature/users'),
		);
		expect((await last()).endsWith('git switch'), `the line is ${await last()}`);
	});

	await check('going in shows what each one is, and Enter runs what is written', async () => {
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('ArrowDown');
		const detail = page.locator('[data-completion-detail]');

		await detail.waitFor();
		expect((await detail.textContent()).includes('read a user'), 'no detail');
		await shot('detail');

		const [menu, frame] = await Promise.all([
			page.locator('[data-completions] > div').boundingBox(),
			page.locator('[data-completions]').boundingBox(),
		]);

		expect(
			menu.x >= frame.x &&
				menu.y >= frame.y &&
				menu.x + menu.width <= frame.x + frame.width &&
				menu.y + menu.height <= frame.y + frame.height,
			'the list goes out of the terminal',
		);
		await page.keyboard.press('Enter');
		await page.waitForTimeout(200);
		expect((await list.count()) === 0, 'the list is still there');
		expect(!(await typed()).includes('feature/users'), 'Enter took one');
	});

	await check('a press takes one, with the quotes it needs', async () => {
		await line('cd tw');
		await list.waitFor();
		await list.getByRole('option').first().click();
		await page.waitForTimeout(150);
		expect((await last()).includes('two words'), await last());
	});

	await check('Escape closes it, and its key opens it again', async () => {
		await line('git st');
		await list.waitFor();
		await page.keyboard.press('Escape');
		await type('a');
		await page.waitForTimeout(250);
		expect((await list.count()) === 0, 'it came back');
		await page.keyboard.press('Control+Space');
		await list.waitFor();
	});

	await check('the grey text goes with the list, or by itself', async () => {
		await turn(GHOST, false);
		await line('git sw');
		await list.waitFor();
		expect((await ghost.count()) === 0, 'there is grey text');
		await turn(GHOST, true);
		await line('git sw');
		await ghost.waitFor();
		// what was run here goes first
		expect((await ghost.textContent()).startsWith('itch'), await ghost.textContent());
		expect(await list.isVisible(), 'there is no list');
		await shot('both');

		await turn(LIST, false);
		await line('git sta');
		await ghost.waitFor();
		expect((await list.count()) === 0, 'there is a list');

		const [grey, cell] = await Promise.all([
			ghost.boundingBox(),
			page.locator('[data-active] .xterm-cursor').first().boundingBox(),
		]);

		expect(
			Math.abs(grey.x - cell.x) < 2 && Math.abs(grey.y - cell.y) < 4,
			`it is at ${grey.x},${grey.y}, the cursor at ${cell.x},${cell.y}`,
		);
		await shot('ghost');
		await page.keyboard.press('ArrowRight');
		await page.waitForTimeout(150);
		expect((await last()).includes('git status'), await last());
		await turn(LIST, true);
	});

	await check('Tab goes over the folders, and Enter only writes', async () => {
		const crumb = page.locator('[data-suggest-crumb]');
		const before = (await typed()).split('\r').length;

		await line('cat s');
		await page.keyboard.press('Escape');
		await page.keyboard.press('Tab');
		await list.waitFor();
		await shot('walk');

		const first = (await names())[0];

		await page.keyboard.press('ArrowRight');
		await page.waitForTimeout(250);
		expect((await last()).includes(first.replace(/[/\\]$/u, '')), await last());
		await list.waitFor();
		await shot('walk-in');
		expect((await crumb.count()) > 0, 'it does not say which folder it is in');
		await page.keyboard.press('ArrowLeft');
		await page.waitForTimeout(250);
		expect((await list.count()) === 1, 'going up closed it');
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Enter');
		await page.waitForTimeout(200);
		expect((await list.count()) === 0, 'it is still there');
		expect((await typed()).split('\r').length === before, 'Enter ran the line');
	});

	await check('near the foot, the list goes over the line', async () => {
		for (let at = 0; at < 26; at++) await page.keyboard.press('Enter');
		await line('git s');
		await list.waitFor();
		await page.waitForTimeout(150);

		const [menu, frame] = await Promise.all([
			page.locator('[data-completions] > div').boundingBox(),
			page.locator('[data-completions]').boundingBox(),
		]);

		expect(
			menu.y >= frame.y && menu.y + menu.height <= frame.y + frame.height,
			'it goes out of the terminal',
		);
		await shot('over');
	});

	await check('it reads as well in dark, and in Spanish', async () => {
		await page.emulateMedia({ colorScheme: 'dark' });
		await line('git switch ');
		await list.waitFor();
		await page.keyboard.press('ArrowDown');
		await page.waitForTimeout(150);
		await shot('dark');

		await page.evaluate(() => localStorage.setItem('ui.locale', 'es'));
		await page.reload();
		await startTerminal(page);
		await page.locator('.xterm-helper-textarea').first().waitFor();
		await terminal();
		await line('git s');
		await list.waitFor();
		await shot('spanish');
		expect(
			(await list.textContent()).includes('Cambiar de rama'),
			await list.textContent(),
		);
	});
});
