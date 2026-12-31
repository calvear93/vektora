#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the bars around
 * what is worked on: their three buttons in each place of the tabs, taking views and
 * tabs to them by dragging and by menu, two things at once, calling it off, giving a
 * tab back, and what is remembered. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/panels-check.mjs [--shots <dir>]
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
const results = [];
const problems = [];

if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

/** A window with terminals open, and what the checks do in it. */
const openWindow = async (address, tabs = 2) => {
	const context = await browser.newContext({
		viewport: { height: 780, width: 1280 },
	});
	const page = await context.newPage();

	page.setDefaultTimeout(5000);
	page.on('pageerror', (error) => problems.push(String(error)));
	page.on('console', (message) => {
		if (message.type() === 'error') problems.push(message.text());
	});
	await page.goto(address, { waitUntil: 'load' });
	await startTerminal(page);
	for (let count = 1; count < tabs; count += 1) {
		await page.keyboard.press('Control+Shift+T');
		await page.getByRole('tab').nth(count).waitFor();
	}

	const bar = (side) => page.locator(`[data-bar="${side}"]`);
	const isOpen = (side, open = true) =>
		page
			.locator(
				`[data-bar="${side}"]${open ? '[data-open]' : ':not([data-open])'}`,
			)
			.waitFor({ state: open ? 'visible' : 'attached' });
	const button = (side) => page.locator(`[data-bar-button="${side}"]`);
	const middle = async (target) => {
		const { height, width, x, y } = await target.boundingBox();

		return { x: x + width / 2, y: y + height / 2 };
	};
	/** Takes something to a point, and says what is on the way before letting go. */
	const drag = async (from, to, { drop = true, during } = {}) => {
		const start = await middle(from);
		const end = 'x' in to ? to : await middle(to);

		await page.mouse.move(start.x, start.y);
		await page.mouse.down();
		await page.mouse.move(start.x + 12, start.y + 12, { steps: 3 });
		await page.mouse.move(end.x, end.y, { steps: 8 });
		await page.waitForTimeout(60);
		if (during) await during();
		if (drop) await page.mouse.up();
	};

	return { bar, button, context, drag, isOpen, middle, page };
};

const { bar, button, context, drag, isOpen, middle, page } = await openWindow(
	url,
	3,
);
const shot = async (name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};
const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		await shot(`failed-${results.length}`);
		results.push({
			error: String(error).split('\n').slice(0, 3).join(' '),
			name,
			ok: false,
		});
		await page.mouse.up();
		await page.keyboard.press('Escape');
	}
};
const tabs = page.getByRole('tab');
const terminals = (side) => bar(side).locator('.xterm');
/** The size and the place of what is at a side, once it is still. */
const sized = async (side) => {
	await page.waitForTimeout(350);

	return bar(side).boundingBox();
};

try {
	await check('each button opens its bar and closes it', async () => {
		for (const side of ['left', 'bottom', 'right']) {
			const wasOpen =
				(await button(side).getAttribute('aria-pressed')) === 'true';

			await button(side).click();
			await isOpen(side, !wasOpen);
			await button(side).click();
			await isOpen(side, wasOpen);
		}
	});

	await check('one with nothing in it says what can go there', async () => {
		await button('bottom').click();
		await bar('bottom').getByText('Nothing here yet').waitFor();
		await shot('1-empty');
		await bar('bottom').getByRole('button', { name: 'Git' }).click();
		await bar('bottom').locator('[data-view="git"]').waitFor();
		// under what is worked on, between the bars at the sides
		const [bottom, right] = [await sized('bottom'), await sized('right')];

		expect(
			// but for the space there is between any two
			Math.abs(bottom.x + bottom.width - right.x) <= 10,
			'it does not end where the right bar starts',
		);
	});

	await check(
		'left with nothing, it closes; the view is where it went',
		async () => {
			await drag(
				bar('bottom').locator('[data-bar-item="git"]'),
				button('left'),
			);
			await isOpen('left');
			await bar('left').locator('[data-view="git"]').waitFor();
			await isOpen('bottom', false);
		},
	);

	await check(
		'a view is taken by its icon to the edge of a closed bar',
		async () => {
			const git = page.getByRole('toolbar', { name: 'Tools' });

			await drag(
				git.getByRole('button', { name: /^Git/u }),
				{ x: 640, y: 735 },
				{
					during: async () => {
						await page.getByText('Bottom bar').first().waitFor();
						await shot('2-view-to-edge');
					},
				},
			);
			await bar('bottom').locator('[data-view="git"]').waitFor();
		},
	);

	await check('and by its title', async () => {
		await sized('bottom');
		await drag(
			bar('bottom').locator('[data-view="git"] header h2').first(),
			await middle(bar('left')),
		);
		await bar('left').locator('[data-view="git"]').waitFor();
	});

	await check(
		'a terminal goes to the bottom, and stays there with its text',
		async () => {
			await tabs.nth(1).click();
			await page.mouse.move(700, 200);
			await page.locator('main .xterm').click();
			await page.keyboard.type('one that stays');
			await drag(
				tabs.nth(1),
				{ x: 700, y: 735 },
				{ during: () => shot('3-tab-to-edge') },
			);
			await terminals('bottom').waitFor();
			expect((await tabs.count()) === 2, 'it is still among the tabs');
			await tabs.first().click();
			await page.mouse.move(700, 200);
			await terminals('bottom').getByText('one that stays').waitFor();
			await shot('4-tab-in-bar');
		},
	);

	await check('what is typed goes to it once it is pressed', async () => {
		await terminals('bottom').click();
		await page.keyboard.type(' and hears');
		await terminals('bottom')
			.getByText('one that stays and hears')
			.waitFor();
		await page.locator('main .xterm').click();
		await page.keyboard.type('up here');
		await page.locator('main .xterm').getByText('up here').waitFor();
	});

	await check('a second one goes beside it, and both are seen', async () => {
		const box = await sized('bottom');

		await drag(
			tabs.nth(1),
			{ x: box.x + box.width - 40, y: box.y + box.height / 2 },
			{ during: () => shot('5-to-half') },
		);
		await page.waitForFunction(
			() =>
				document.querySelectorAll('[data-bar="bottom"] .xterm')
					.length === 2,
		);
		await shot('6-halves');
	});

	await check('Escape leaves all as it was', async () => {
		const item = bar('bottom').locator('[data-bar-item]').first();

		await drag(item, { x: 640, y: 200 }, { drop: false });
		await page.keyboard.press('Escape');
		await page.mouse.up();
		await page.waitForTimeout(300);
		expect((await terminals('bottom').count()) === 2, 'it moved');
		expect(
			(await page.locator('[data-ghost]').count()) === 0,
			'what followed the pointer is still there',
		);
	});

	await check('one is put before the other among the names', async () => {
		const items = bar('bottom').locator('[data-bar-item]');
		const first = await items.first().getAttribute('data-bar-item');

		// to the names of the other half, before what it has
		const goal = await items.nth(1).boundingBox();

		await drag(items.first(), { x: goal.x + 8, y: goal.y + 8 });
		await page.waitForFunction(
			() =>
				document.querySelectorAll('[data-bar="bottom"] [data-bar-half]')
					.length === 1,
		);
		expect(
			(await items.first().getAttribute('data-bar-item')) === first,
			'it is not where it was let go',
		);
	});

	await check(
		'it goes back among the tabs, dragged and by its menu',
		async () => {
			const items = bar('bottom').locator('[data-bar-item]');

			await drag(items.first(), page.getByRole('tablist'));
			await page.waitForFunction(
				() => document.querySelectorAll('[role="tab"]').length === 2,
			);
			await items.first().click({ button: 'right' });
			await shot('7-menu');
			await page
				.getByRole('menuitem', { name: 'Move back to the tabs' })
				.click();
			await page.waitForFunction(
				() => document.querySelectorAll('[role="tab"]').length === 3,
			);
			await isOpen('bottom', false);
		},
	);

	await check('the menu of a tab takes it to a bar', async () => {
		await tabs.nth(2).click({ button: 'right' });
		await page
			.getByRole('menuitem', { exact: true, name: 'Move to' })
			.click();
		await page
			.getByRole('menuitem', { name: 'Move to the right bar' })
			.click();
		await terminals('right').waitFor();
		await shot('8-right');
	});

	await check('its height is set, made larger, and remembered', async () => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page
			.getByRole('combobox', { name: 'Search' })
			.fill('move this tab to the bottom');
		await page.keyboard.press('Enter');
		await terminals('bottom').waitFor();

		const before = await sized('bottom');

		await bar('bottom').getByRole('separator').click();
		for (let step = 0; step < 4; step += 1)
			await page.keyboard.press('ArrowUp');

		const after = await sized('bottom');

		expect(
			after.height - before.height === 64,
			`it grew ${after.height - before.height}`,
		);
		await bar('bottom')
			.getByRole('button', { name: 'Make it larger' })
			.click();
		expect(
			(await sized('bottom')).height > after.height + 100,
			'it is not larger',
		);
		await bar('bottom')
			.getByRole('button', { name: 'Back to its size' })
			.click();
		expect(
			(await sized('bottom')).height === after.height,
			'it lost its size',
		);
		expect(
			await page.evaluate(() =>
				localStorage.getItem('vektora.bars').includes(`"width":${324}`),
			),
			'its size is not kept',
		);
	});

	await check('closing its bar gives the keyboard back', async () => {
		await terminals('bottom').click();
		await page.keyboard.press('Control+Shift+L');
		await isOpen('bottom', false);
		await page.keyboard.type('here again');
		await page.locator('main .xterm').getByText('here again').waitFor();
		await page.keyboard.press('Control+Shift+L');
		await terminals('bottom').waitFor();
	});

	await check('the layout goes back to the usual one', async () => {
		await button('left').click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Reset layout' }).click();
		await page.waitForFunction(
			() =>
				document.querySelectorAll('[role="tab"]').length === 3 &&
				document.querySelectorAll('[data-bar="bottom"] [data-bar-item]')
					.length === 0,
		);
	});

	// the other places of the tabs
	for (const place of ['side', 'top']) {
		const other = await openWindow(`${url}/?tabs=${place}`);

		await check(`with the tabs at the ${place}, the same`, async () => {
			for (const side of ['left', 'bottom', 'right'])
				await other.button(side).waitFor();
			// away from its strip first, and then down
			await other.drag(other.page.getByRole('tab').first(), {
				x: 640,
				y: 735,
			});
			await other.bar('bottom').locator('.xterm').waitFor();
			await other.button('left').click();
			await other.isOpen('left');
			await other.page.waitForTimeout(350);
			await other.drag(
				other.bar('left').locator('[data-bar-item="http"]'),
				other.button('right'),
			);
			await other.bar('right').locator('[data-view="http"]').waitFor();
			if (shots)
				await other.page.screenshot({
					path: join(shots, `9-${place}.png`),
				});
		});
		await other.context.close();
	}
	await context.close();
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exitCode = failed.length + problems.length > 0 ? 1 : 0;
