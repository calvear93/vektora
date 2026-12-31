#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that the buttons of a
 * panel sit each on an island of its own and are reordered by dragging, that the order
 * is remembered, and that the settings stay last in the rail, apart from the rest.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/tool-order-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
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
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});
const page = await browser.newPage({
	viewport: { height: 820, width: 1280 },
});
const results = [];
let failure;

page.setDefaultTimeout(8000);

/** The buttons of a bar, as they are in sight. */
const toolsOf = (bar) =>
	page.evaluate(
		(selector) =>
			[...document.querySelectorAll(`${selector} [data-tool]`)].map(
				(tool) => tool.dataset.tool,
			),
		bar,
	);

/** Drags a button of a bar onto the place of another, slowly as a hand would. */
const drag = async (bar, from, to, isAfter) => {
	const box = (id) =>
		page.locator(`${bar} [data-tool="${id}"]`).first().boundingBox();
	const [start, end] = [await box(from), await box(to)];
	const middle = ({ height, width, x, y }) => ({
		x: x + width / 2,
		y: y + height / 2,
	});
	const [a, b] = [middle(start), middle(end)];
	const isAcross = Math.abs(b.x - a.x) > Math.abs(b.y - a.y);
	const past = isAfter ? 4 : -4;

	await page.mouse.move(a.x, a.y);
	await page.mouse.down();
	await page.mouse.move(
		isAcross ? b.x + past : b.x,
		isAcross ? b.y : b.y + past,
		{ steps: 12 },
	);
	await page.mouse.up();
};

/** Tries something again until it goes well, for a while. */
const expectToPass = async (run, tries = 20) => {
	for (let left = tries; ; left--) {
		try {
			return await run();
		} catch (error) {
			if (left === 0) throw error;
		}
	}
};

const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		results.push({ name, ok: false, error: String(error) });
		failure ??= error;
	}
};

try {
	await page.goto(url);
	await page.evaluate(() => localStorage.removeItem('vektora.tool-orders'));
	await page.reload();
	await startTerminal(page);

	const files = 'section[aria-label="Files"] [data-tool-bar]';
	const rail = '[data-rail] [data-tool-bar]';

	await page.locator('[data-rail] [data-tool="files"]').click();
	await page.locator(`${files} [data-tool]`).first().waitFor();

	await check('each button of the panel is apart from the next', async () => {
		const looks = await page.evaluate((selector) => {
			const tools = [
				...document.querySelectorAll(`${selector} [data-tool]`),
			];

			return tools.map((tool) => {
				const style = getComputedStyle(tool);
				const box = tool.getBoundingClientRect();

				return {
					left: box.left,
					radius: Number.parseFloat(style.borderRadius),
					right: box.right,
				};
			});
		}, files);

		expect(looks.length >= 2, 'the panel shows fewer than two buttons');
		for (const [at, look] of looks.entries()) {
			expect(
				look.radius > 0,
				`a button has square corners: ${JSON.stringify(look)}`,
			);
			if (at > 0)
				expect(
					look.left - looks[at - 1].right >= 3,
					'two buttons touch each other',
				);
		}
		if (shots)
			await page
				.locator('section[aria-label="Files"]')
				.first()
				.screenshot({ path: join(shots, '01-islands.png') });
	});

	await check(
		'a button of the panel goes where it is dragged, and stays there',
		async () => {
			const before = await toolsOf(files);

			await drag(files, before[0], before[1], true);

			const after = await toolsOf(files);

			expect(
				after[0] === before[1] && after[1] === before[0],
				`dragged, the order is ${after} (it was ${before})`,
			);
			// the click that ends a drag does nothing: no file is being named
			expect(
				(await page.getByRole('textbox', { name: /name/i }).count()) ===
					0,
				'letting a button go ran what it does',
			);

			// one that was kept before it was a setting is taken to them, once
			await page.evaluate(
				(order) =>
					localStorage.setItem(
						'vektora.tool-orders',
						JSON.stringify({ files: order }),
					),
				after,
			);
			await page.reload();
			await startTerminal(page).catch(() => {});
			await page.locator(`${files} [data-tool]`).first().waitFor();
			await expectToPass(async () => {
				expect(
					String(await toolsOf(files)) === String(after),
					'the order of before was not taken to the settings',
				);
				expect(
					(await page.evaluate(() =>
						localStorage.getItem('vektora.tool-orders'),
					)) === null,
					'the order of before is still kept apart',
				);
			});
		},
	);

	await check('a button of the panel moves with the keys too', async () => {
		const before = await toolsOf(files);

		// a terminal that has just come back takes the keys for itself: until it is done
		const tool = page.locator(`${files} [data-tool="${before[0]}"]`);

		await expectToPass(async () => {
			await tool.focus();
			await page.waitForTimeout(150);
			expect(
				await tool.evaluate(
					(button) => button === document.activeElement,
				),
				'the button does not keep the keys',
			);
		});
		await page.keyboard.press('Alt+Shift+ArrowRight');
		await page
			.waitForFunction(
				([selector, id]) =>
					document.querySelectorAll(`${selector} [data-tool]`)[1]
						?.dataset.tool === id,
				[files, before[0]],
				{ timeout: 2000 },
			)
			.catch(() => {});

		const after = await toolsOf(files);

		expect(
			after[1] === before[0],
			`with the keys, the order is ${after} (it was ${before})`,
		);
	});

	await check(
		'the tools of the rail are reordered, and the settings stay last and apart',
		async () => {
			await page.locator(`${rail} [data-tool]`).first().waitFor();

			const before = await toolsOf(rail);

			expect(before.length >= 3, `the rail has ${before}`);
			expect(!before.includes('settings'), 'the settings can be dragged');

			await drag(rail, before[0], before[2], true);

			const after = await toolsOf(rail);

			expect(
				after.indexOf(before[0]) === 2,
				`dragged, the rail has ${after} (it had ${before})`,
			);

			const apart = await page.evaluate((selector) => {
				const bar = document.querySelector(selector);
				const all = [...bar.querySelectorAll('button')];
				const last = all.at(-1);
				const tools = [...bar.querySelectorAll('[data-tool]')];
				const gap = (a, b) =>
					b.getBoundingClientRect().top -
					a.getBoundingClientRect().bottom;

				return {
					between: gap(tools[0], tools[1]),
					isFixed: last.dataset.fixed !== undefined,
					line: getComputedStyle(last, '::before').height,
					toSettings: gap(tools.at(-1), last),
				};
			}, rail);

			expect(apart.isFixed, 'the settings are not the last of the rail');
			expect(
				apart.toSettings >= apart.between + 8 && apart.line === '1px',
				`the settings are not apart: ${JSON.stringify(apart)}`,
			);
			if (shots)
				await page
					.locator('[data-rail]')
					.screenshot({ path: join(shots, '02-rail.png') });
		},
	);

	await check(
		'a drag that is called off leaves the order as it was',
		async () => {
			const before = await toolsOf(files);
			const box = await page
				.locator(`${files} [data-tool="${before[0]}"]`)
				.boundingBox();
			const to = await page
				.locator(`${files} [data-tool="${before[1]}"]`)
				.boundingBox();

			await page.mouse.move(
				box.x + box.width / 2,
				box.y + box.height / 2,
			);
			await page.mouse.down();
			await page.mouse.move(
				to.x + to.width / 2 + 4,
				to.y + to.height / 2,
				{
					steps: 10,
				},
			);
			await page.keyboard.press('Escape');
			await page.mouse.up();
			expect(
				String(await toolsOf(files)) === String(before),
				`called off, the order is ${await toolsOf(files)}`,
			);
		},
	);
} catch (error) {
	failure ??= error;
	results.push({ name: 'the check itself', ok: false, error: String(error) });
	if (shots) await page.screenshot({ path: join(shots, 'failure.png') });
} finally {
	await page.evaluate(() => localStorage.removeItem('vektora.tool-orders'));
	await browser.close();
}

console.log(JSON.stringify(results, null, 2));
if (failure) process.exit(1);
