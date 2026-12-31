/*
 * Checks in a real browser, over the preview, that the language of a file is chosen from
 * the status bar: for it, for all that end as it does, and back to what its name tells.
 *
 *   bun run dev
 *   PLAYWRIGHT_CORE=<folder> node e2e/language-check.mjs [url] [--shots <folder>]
 */
import { checks } from './check.lib.mjs';
import { showFiles, startTerminal } from './start.lib.mjs';

await checks(
	async ({ check, expect, page, shot }) => {
		const language = page.getByRole('button', { name: /^Language: / });
		const colours = () =>
			page
				.locator(
					'[data-code-viewer] .cm-line span[class]:not(.cm-matchingBracket)',
				)
				.count();
		const pick = async (typed) => {
			await language.click();
			await page.getByRole('combobox').fill(typed);
			await page.getByRole('option').first().waitFor();
			await page.keyboard.press('Enter');
			await page.getByRole('dialog').waitFor({ state: 'detached' });
		};

		await startTerminal(page);
		await showFiles(page);
		await page
			.getByRole('treeitem', { exact: true, name: 'package.json' })
			.click();
		await language.waitFor();

		await check('the status bar says the language', async () => {
			expect(
				(await language.getAttribute('aria-label')) ===
					'Language: JSON',
				'it is not JSON',
			);
			await page.waitForTimeout(900);
			expect((await colours()) > 0, 'it has no colours');
		});

		await check('another one is found by its name and used', async () => {
			await language.click();
			await shot('01-languages');
			await page.keyboard.press('Escape');
			await pick('yaml');
			expect(
				(await language.getAttribute('aria-label')) ===
					'Language: YAML',
				'it is not YAML',
			);
		});

		await check('plain text takes the colours away', async () => {
			await pick('plain');
			await page.waitForTimeout(200);
			expect((await colours()) === 0, 'it still has colours');
		});

		await check('it is kept for every file that ends so', async () => {
			await pick('always');
			await page.reload();
			await startTerminal(page);
			await showFiles(page);
			await page
				.getByRole('treeitem', { exact: true, name: 'package.json' })
				.click();
			await language.waitFor();
			expect(
				(await language.getAttribute('aria-label')) ===
					'Language: Plain text',
				'it was forgotten',
			);
			await shot('02-plain');
			await pick('detect');
			expect(
				(await language.getAttribute('aria-label')) ===
					'Language: JSON',
				'it does not go by its name again',
			);
		});
	},
	{ path: '/?tabs=side' },
);
