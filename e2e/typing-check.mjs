/*
 * Checks in a real browser, over the preview, that what is written goes to the terminal
 * on show from anywhere that is not written in, and stays where it is from the rest.
 *
 *   bun run dev
 *   PLAYWRIGHT_CORE=<folder> node e2e/typing-check.mjs [url] [--shots <folder>]
 */
import { checks } from './check.lib.mjs';
import {
	applySettings,
	goToSetting,
	showFiles,
	startTerminal,
} from './start.lib.mjs';

await checks(
	async ({ check, expect, page, shot }) => {
		let count = 0;
		const has = (word) =>
			page.evaluate(
				(text) =>
					Object.values(globalThis.__vektoraTerminals()).some(
						(screen) => screen.replaceAll('\n', '').includes(text),
					),
				word,
			);
		/** Writes a word and says whether a terminal got all of it. */
		const reaches = async () => {
			const word = `typed${++count}z`;

			await page.keyboard.type(word);
			await page.waitForTimeout(250);

			return has(word);
		};
		const tree = page.getByRole('tree');

		await startTerminal(page);
		await showFiles(page);
		await page.waitForTimeout(400);

		await check('from a button of the bars', async () => {
			await page.getByRole('button', { name: /^Branch:/u }).focus();
			expect(await reaches(), 'the word was lost');
		});

		await check('a button of the bars leaves it where it was', async () => {
			const larger = page.getByRole('button', { name: /: larger$/u });

			await page.locator('[data-pane]').first().click();
			await larger.first().click();
			expect(
				await page.evaluate(() =>
					Boolean(document.activeElement?.closest('[data-pane]')),
				),
				'the button took the keyboard',
			);
			await page.keyboard.press('Control+0');
		});

		await check('from a row of the files', async () => {
			await tree.getByRole('treeitem').first().click();
			expect(await reaches(), 'the word was lost');
		});

		await check('from an empty part of a panel', async () => {
			await page.evaluate(() => document.activeElement?.blur());
			expect(await reaches(), 'the word was lost');
		});

		await check('an accent and a paste get there too', async () => {
			await page.evaluate(() => document.activeElement?.blur());
			await page.keyboard.insertText('');
			await page.evaluate(() =>
				navigator.clipboard.writeText('pasted-here'),
			);
			await page.keyboard.press('Control+v');
			await page.waitForTimeout(300);
			expect(await has('pasted-here'), 'the paste was lost');
		});

		await check('a paste cannot end itself and go on as typed', async () => {
			// what the shell is sent: on the screen an escape is not seen
			await page.evaluate(async () => {
				const { ipc } = await import('/src/app/ipc/ipc.ts');
				const core = ipc();
				const write = core.ptyWrite;

				globalThis.__sent = '';
				core.ptyWrite = (id, data) => {
					globalThis.__sent += data;

					return write(id, data);
				};
			});

			const sent = () => page.evaluate(() => globalThis.__sent);
			const evil = (word) => `${word}\u001B[201~after`;

			await page.evaluate(() => document.activeElement?.blur());
			await page.evaluate(
				(text) => navigator.clipboard.writeText(text),
				evil('keys'),
			);
			await page.keyboard.press('Control+v');
			await page.waitForTimeout(300);
			expect(
				(await sent()).includes('keys[201~after'),
				`by the keys: ${JSON.stringify(await sent())}`,
			);

			// as the system pastes: the event, and not the keys
			await page.evaluate((text) => {
				const clipboardData = new DataTransfer();

				clipboardData.setData('text/plain', text);
				document
					.querySelector('[data-pane] .xterm-helper-textarea')
					.dispatchEvent(
						new ClipboardEvent('paste', {
							bubbles: true,
							cancelable: true,
							clipboardData,
						}),
					);
			}, evil('event'));
			await page.waitForTimeout(300);
			expect(
				(await sent()).includes('event[201~after'),
				`by the event: ${JSON.stringify(await sent())}`,
			);
		});

		await check('a program copies only while it may', async () => {
			const clipboard = () =>
				page.evaluate(() => navigator.clipboard.readText());
			const line = async (text) => {
				await page.locator('[data-pane]').first().click();
				// what was left written is sent first
				await page.keyboard.press('Enter');
				await page.keyboard.type(text);
				await page.keyboard.press('Enter');
				await page.waitForTimeout(400);
			};

			await line('copy by itself');
			expect((await clipboard()) === 'by itself', 'it was not copied');

			await page.keyboard.press('Control+,');

			const settings = page.getByRole('dialog', { name: 'Settings' });

			await goToSetting(settings, 'terminal/clipboard');
			await settings
				.getByRole('switch', { name: 'Programs may copy' })
				.click();
			await shot('program-copies');
			await applySettings(page);
			await page.keyboard.press('Escape');
			await settings.waitFor({ state: 'hidden' });

			await line('copy against my will');
			expect(
				(await clipboard()) === 'by itself',
				`it copied: ${await clipboard()}`,
			);
		});

		await check('a field keeps what is written in it', async () => {
			await page.keyboard.press('Control+Shift+K');

			const search = page.getByRole('combobox', { name: 'Search' });

			await search.waitFor();
			expect(!(await reaches()), 'the terminal got it');
			expect(
				(await search.inputValue()).startsWith('typed'),
				'the search did not get it',
			);
			await page.keyboard.press('Escape');
		});

		await check('a file that is read lets it go beside it', async () => {
			await tree
				.getByRole('treeitem', { exact: true, name: 'package.json' })
				.click({ modifiers: ['Control'] });
			await page.locator('[data-code-viewer]').first().waitFor();
			await page.waitForTimeout(400);
			await page.locator('.cm-content').first().click();

			const isBeside = await page
				.locator('[data-pane]')
				.first()
				.isVisible();
			const got = await reaches();

			expect(
				got === isBeside,
				`the terminal is ${isBeside ? 'in' : 'out of'} sight and ${got ? 'got' : 'lost'} it`,
			);
			await shot('01-file');
		});
	},
	{ path: '/?tabs=side' },
);
