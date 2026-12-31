#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that a terminal stays
 * at its last line unless the person went up: printing, another size, a history that is
 * erased and printed again, another tab and back; and the arrow that goes down.
 *
 *   node e2e/terminal-scroll-check.mjs [--shots <dir>]
 */
import { checks } from './check.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const terminal = page.locator('[data-pane] .xterm').first();
	const arrow = page.getByRole('button', { name: /^Go to the end/u });
	const run = async (command) => {
		await terminal.click();
		await page.keyboard.type(command);
		await page.keyboard.press('Enter');
	};
	/** The last row on show, and the first. */
	const shown = () =>
		page
			.locator('.xterm-rows')
			.first()
			.evaluate((rows) =>
				[...rows.children]
					.map((row) => row.textContent.trim())
					.filter(Boolean),
			);
	const up = async (notches = 4) => {
		await terminal.hover();
		for (let one = 0; one < notches; one += 1) {
			await page.mouse.wheel(0, -200);
			await page.waitForTimeout(30);
		}
		await page.waitForTimeout(500);
	};

	await page
		.getByRole('button', { name: /^New terminal/u })
		.first()
		.click();
	await terminal.waitFor();
	await page.waitForTimeout(500);

	await check('it follows what is printed, with no arrow', async () => {
		await run('lines 200');
		await page.waitForTimeout(400);
		const rows = await shown();

		expect(rows.includes('row 200'), `the last rows are ${rows.slice(-3)}`);
		expect((await arrow.count()) === 0, 'the arrow shows at the end');
	});

	await check(
		'the person goes up: it stays there, and tells of what is new',
		async () => {
			await run('slowly 20');
			await up();
			await arrow.waitFor();
			const [first] = await shown();

			await page.waitForTimeout(1800);
			expect((await shown())[0] === first, 'it moved while it was read');
			expect(
				(await arrow.getAttribute('title'))?.includes('something new'),
				`the arrow says ${await arrow.getAttribute('title')}`,
			);
			await shot('arrow');
		},
	);

	await check(
		'the arrow goes down and keeps the keyboard in the terminal',
		async () => {
			await terminal.click();
			await arrow.click();
			await page.waitForTimeout(400);
			expect((await shown()).includes('row 20'), 'it did not go down');
			expect((await arrow.count()) === 0, 'the arrow stays');
			expect(
				await page.evaluate(() =>
					document.activeElement?.classList.contains(
						'xterm-helper-textarea',
					),
				),
				'the terminal lost the keyboard',
			);
		},
	);

	await check('its key goes down too', async () => {
		await up();
		await arrow.waitFor();
		await page.keyboard.press('Alt+End');
		await page.waitForTimeout(400);
		expect((await arrow.count()) === 0, 'it is still up');
	});

	await check(
		'a history erased and printed again ends at the last line',
		async () => {
			await run('redraw 150');
			await up();
			await page.waitForTimeout(1800);
			const rows = await shown();

			expect(
				rows.includes('row 150'),
				`it shows ${rows[0]} to ${rows.at(-1)}`,
			);
		},
	);

	await check('another size does not take it from its end', async () => {
		for (const height of [500, 860, 420, 860]) {
			await page.setViewportSize({ height, width: 1440 });
			await page.waitForTimeout(350);
			const rows = await shown();

			expect(
				rows.includes('row 150'),
				`at ${height} it ends in ${rows.at(-1)}`,
			);
		}
	});

	await check(
		'printed to while another tab is on show, and shown smaller',
		async () => {
			await run('slowly 90');
			await page.keyboard.press('Control+Shift+T');
			await page.waitForTimeout(1900);
			await page.setViewportSize({ height: 460, width: 1440 });
			await page.keyboard.press('Alt+1');
			await page.waitForTimeout(600);
			const rows = await shown();

			expect(rows.includes('row 90'), `it ends in ${rows.at(-1)}`);
			expect((await arrow.count()) === 0, 'the arrow shows');
			await page.setViewportSize({ height: 860, width: 1440 });
		},
	);

	await check('going up, away and back keeps the place', async () => {
		await up();
		const [first] = await shown();

		await page.keyboard.press('Alt+2');
		await page.waitForTimeout(400);
		await page.keyboard.press('Alt+1');
		await page.waitForTimeout(500);
		expect(
			(await shown())[0] === first,
			`it was at ${first}, now ${(await shown())[0]}`,
		);
	});

	await check('writing goes down', async () => {
		await terminal.click();
		await page.keyboard.type('x');
		await page.waitForTimeout(300);
		expect((await arrow.count()) === 0, 'it is still up');
	});
});
