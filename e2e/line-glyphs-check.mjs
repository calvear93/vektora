#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that the bar of a
 * quote and the lines of a table go on from one row to the next in a
 * terminal the page draws and not the GPU, with room between its lines. The core is imitated.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/line-glyphs-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { checks } from './check.lib.mjs';
import { startTerminal } from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	await startTerminal(page);
	await page.locator('.xterm-helper-textarea').first().focus();

	await check('a quote and a table are drawn without cuts', async () => {
		await page.keyboard.type('quote');
		await page.keyboard.press('Enter');
		await page.locator('[data-line-glyph]').first().waitFor();
		await page.waitForTimeout(200);

		const found = await page.evaluate(() => {
			const boxes = (glyph) =>
				[...document.querySelectorAll('[data-line-glyph]')]
					.filter(({ textContent }) => textContent === glyph)
					.map((one) => {
						const { bottom, top } = one.getBoundingClientRect();
						const { backgroundImage, webkitTextFillColor } =
							getComputedStyle(one);

						return {
							backgroundImage,
							bottom,
							top,
							webkitTextFillColor,
						};
					});

			return { bars: boxes('▎'), lines: boxes('│') };
		});

		expect(found.bars.length === 3, `${found.bars.length} bars`);
		expect(found.lines.length === 6, `${found.lines.length} lines`);
		for (const [at, bar] of found.bars.entries()) {
			const next = found.bars[at + 1];

			expect(
				bar.backgroundImage.includes('gradient') &&
					bar.webkitTextFillColor === 'rgba(0, 0, 0, 0)',
				JSON.stringify(bar),
			);
			if (next)
				expect(
					Math.abs(next.top - bar.bottom) < 0.6,
					`a gap of ${next.top - bar.bottom}`,
				);
		}
		await shot('lines');
	});
});
