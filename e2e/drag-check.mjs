#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what is dragged
 * and who has the keyboard: a tab follows the pointer while the others make room for
 * it, goes in a group and out of it; a group moves whole by its name; Escape leaves
 * all as it was. With the tabs along the top, at the side and narrow. The colour of a
 * group is the one of its tabs, but for those with one of their own. And a terminal
 * that opens takes the keyboard, however it was opened. The core is imitated
 * (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/drag-check.mjs [--shots <dir>]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const url = process.env.VEKTORA_URL ?? 'http://localhost:1420/?tabs=side';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];

const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

const same = (actual, expected, what) =>
	expect(actual === expected, `${what}: ${actual}, not ${expected}`);

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

/** A page with the tabs `a [api: b c] d`, laid out in one of three ways. */
const open = async (name, { layout, ...options }) => {
	const context = await browser.newContext({
		// along the top, the four tabs and the name of their group fit without scrolling
		viewport: { height: 780, width: layout === 'top' ? 1800 : 1360 },
		...options,
	});
	const page = await context.newPage();
	const tabs = page.getByRole('tab');
	const tab = (title) =>
		page
			.locator('[data-tab-id]')
			.filter({ has: page.getByText(title, { exact: true }) });
	const chip = page.locator('[data-group-id]');
	const ghost = page.locator('[data-ghost]');
	const center = async (locator) => {
		const box = await locator.boundingBox();

		return {
			...box,
			x: box.x + box.width / 2,
			y: box.y + box.height / 2,
		};
	};
	/** The bar, as a text: `a [api: b c] d`. */
	const bar = () =>
		page.evaluate(() =>
			[
				...document.querySelectorAll(
					'[role="tablist"] > [data-tab-id], [role="tablist"] > [data-group-section]',
				),
			]
				.map((element) => {
					const names = (root) =>
						[...root.querySelectorAll('[role="tab"]')].map(
							// its letters, when it wears them, are in capitals
							(tab) => tab.textContent.trim()[0].toLowerCase(),
						);

					return element.dataset.groupSection
						? `[${names(element).join(' ')}]`
						: names(element)[0];
				})
				.join(' '),
		);
	const quick = async (text) => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
		await page.keyboard.press('Enter');
		await page.getByRole('combobox').waitFor({ state: 'detached' });
	};
	const rename = async (index, title) => {
		await tabs.nth(index).dblclick();
		await page.locator('[data-rename]').waitFor();
		await page.keyboard.type(title);
		await page.keyboard.press('Enter');
		await tab(title).waitFor();
	};
	const settle = () =>
		page.waitForFunction(() => !document.querySelector('[data-lifted]'));
	/** Takes something and moves it by some pixels, without letting it go. */
	const take = async (locator, dx, dy = 0) => {
		const from = await center(locator);

		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(from.x + dx, from.y + dy, { steps: 8 });

		return from;
	};
	const drop = async () => {
		await page.mouse.up();
		await settle();
	};
	const typing = () =>
		page.evaluate(() =>
			Boolean(document.activeElement?.closest('[data-pane-frame]')),
		);
	const shot = async (step) => {
		if (shots)
			await page.screenshot({ path: join(shots, `${name}-${step}.png`) });
	};
	const check = async (what, run) => {
		try {
			await run();
			results.push({ name: `${name}: ${what}`, ok: true });
		} catch (error) {
			await shot('failed').catch(() => undefined);
			await page.mouse.up().catch(() => undefined);
			results.push({
				error: String(error).split('\n').slice(0, 6).join(' / '),
				name: `${name}: ${what}`,
				ok: false,
			});
		}
	};

	page.setDefaultTimeout(6000);
	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
	await page.goto(url, { timeout: 30_000, waitUntil: 'networkidle' });
	await page.evaluate(() => document.fonts.ready);
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await tabs.first().waitFor();
	for (let count = 2; count <= 4; count++) {
		await page
			.getByRole('button', { exact: true, name: 'New tab' })
			.click();
		await page.waitForFunction(
			(wanted) =>
				document.querySelectorAll('[role="tab"]').length === wanted,
			count,
		);
	}

	const isTop = await page.evaluate(
		() =>
			document.querySelector('[role="tablist"]').ariaOrientation !==
			'vertical',
	);

	if (isTop !== (layout === 'top')) await quick('Show the tabs at the');
	for (const [index, title] of ['a', 'b', 'c', 'd'].entries())
		await rename(index, title);
	await tab('b').click({ button: 'right' });
	await page.getByRole('menuitem', { name: 'New group' }).click();
	// a new group asks for its name right away
	await page.locator('[data-rename]').waitFor();
	await page.keyboard.press('Enter');
	await chip.waitFor();
	// a scroll of the terminal closes a menu: it is done with it by then
	await page.waitForTimeout(300);
	await tab('c').click({ button: 'right' });
	await page.getByRole('menuitem', { exact: true, name: 'Group' }).click();
	await page
		.getByRole('menuitem', { name: 'Add to group: Group 1' })
		.click()
		.catch(async (error) => {
			await shot('setup');
			throw error;
		});
	if (layout === 'narrow')
		await page.getByRole('button', { name: 'Show icons only' }).click();
	await page.waitForTimeout(400);

	return {
		bar,
		center,
		check,
		chip,
		context,
		drop,
		ghost,
		page,
		quick,
		settle,
		shot,
		tab,
		tabs,
		take,
		typing,
	};
};

/** How far a tab and a gap go along the bar. */
const along = (layout, by) => (layout === 'top' ? [by, 0] : [0, by]);

const dragging = async (name, options) => {
	const { layout } = options;
	const app = await open(name, options);
	const { bar, center, check, chip, drop, ghost, page, shot, tabs, take } =
		app;
	const nth = (index) => page.locator('[data-tab-id]').nth(index);
	const size = async (locator) => {
		const box = await locator.boundingBox();

		return layout === 'top' ? box.width : box.height;
	};

	await check('it starts with a group of two', async () => {
		same(await bar(), 'a [b c] d', 'the bar');
		await shot('01-start');
	});

	await check('a dragged tab follows the pointer', async () => {
		const wide = await size(nth(0));
		const from = await take(nth(0), ...along(layout, wide * 0.3));
		const copy = await center(ghost);

		await shot('02-lifted');
		expect(
			Math.abs(copy.x - from.x - along(layout, wide * 0.3)[0]) < 6 &&
				Math.abs(copy.y - from.y - along(layout, wide * 0.3)[1]) < 6,
			`it is at ${copy.x},${copy.y}, taken at ${from.x},${from.y}`,
		);
		expect(
			(await nth(0).getAttribute('data-lifted')) !== null,
			'its place is not a gap',
		);
		await drop();
		same(await bar(), 'a [b c] d', 'a short drag changed the bar');
		same(await ghost.count(), 0, 'the copy stayed');
	});

	await check('it goes in a group, and the others make room', async () => {
		const goal = await center(nth(1));
		const from = await center(nth(0));

		// past the name of the group and the middle of its first tab
		await take(
			nth(0),
			...along(
				layout,
				layout === 'top' ? goal.x - from.x : goal.y - from.y,
			),
		);
		same(await bar(), '[b a c] d', 'the bar while it is dragged');
		await shot('03-in-group');
		await drop();
		same(await bar(), '[b a c] d', 'the bar');
		same(
			await nth(1).getAttribute('data-color'),
			await chip.getAttribute('data-color'),
			'the colour of the tab in the group',
		);
	});

	await check('Escape leaves all as it was', async () => {
		await take(nth(3), ...along(layout, -2000));
		expect((await bar()) !== '[b a c] d', 'nothing moved to begin with');
		await page.keyboard.press('Escape');
		await app.settle();
		same(await bar(), '[b a c] d', 'the bar');
		await page.mouse.up();
		same(await ghost.count(), 0, 'the copy stayed');
	});

	await check('it goes out of the group, past its end', async () => {
		const wide = await size(nth(1));

		await take(nth(1), ...along(layout, wide * 1.55));
		await drop();
		same(await bar(), '[b c] a d', 'the bar');
		same(
			await nth(2).getAttribute('data-color'),
			null,
			'the colour of the tab out of the group',
		);
	});

	await check('a group moves whole, by its name', async () => {
		await take(chip, ...along(layout, 2000));
		same(await bar(), 'a d [b c]', 'the bar while it is dragged');
		await shot('04-group');
		await drop();
		same(await bar(), 'a d [b c]', 'the bar');
		same(
			await chip.getAttribute('aria-expanded'),
			'true',
			'the drag folded the group',
		);
		await take(
			chip,
			...along(
				layout,
				-1.4 * (await size(nth(0))) - (layout === 'top' ? 0 : 8),
			),
		);
		await drop();
		same(await bar(), 'a [b c] d', 'the bar, back');
	});

	await check('a tab dropped on a folded group goes in', async () => {
		await chip.click();
		await page.waitForFunction(
			() => document.querySelectorAll('[role="tab"]').length <= 3,
		);
		// once the others slid to their new places
		await page.waitForTimeout(300);

		const goal = await center(chip);
		const from = await center(tabs.last());

		await take(
			tabs.last(),
			...along(
				layout,
				layout === 'top' ? goal.x - from.x : goal.y - from.y,
			),
		);
		await shot('05-folded');
		await drop();
		await chip.click();
		await page.waitForFunction(
			() => document.querySelectorAll('[role="tab"]').length === 4,
		);
		same(await bar(), 'a [b c d]', 'the bar');
	});

	await check('held on a folded group, it opens for it', async () => {
		// the bar is a [b c d]
		await chip.click();
		await page.waitForFunction(
			() => document.querySelectorAll('[role="tab"]').length <= 3,
		);
		await page.waitForTimeout(300);

		const goal = await center(chip);
		const from = await center(nth(0));

		await take(
			nth(0),
			...along(
				layout,
				layout === 'top' ? goal.x - from.x : goal.y - from.y,
			),
		);
		await page.getByText('Add to Group 1').waitFor();
		await page.waitForFunction(
			() => document.querySelectorAll('[role="tab"]').length === 4,
		);
		await shot('06-opened');
		await page.keyboard.press('Escape');
		await page.mouse.up();
		await page.waitForTimeout(400);
		expect(
			(await chip.getAttribute('aria-expanded')) === 'false',
			'it stayed open',
		);
		await chip.click();
		await page.waitForTimeout(400);
		same(await bar(), 'a [b c d]', 'the bar');
	});

	await check('let go on another tab, the two make a group', async () => {
		// b out of the group first, to be a loose one
		const last = await center(tabs.last());
		const second = await center(nth(1));

		await take(
			nth(1),
			...along(
				layout,
				(layout === 'top' ? last.x - second.x : last.y - second.y) +
					(await size(tabs.last())) * 1.2,
			),
		);
		await drop();
		same(await bar(), 'a [c d] b', 'the bar with b out');

		const goal = await center(nth(0));
		const from = await center(tabs.last());

		await take(
			tabs.last(),
			...along(
				layout,
				layout === 'top' ? goal.x - from.x : goal.y - from.y,
			),
		);
		await page.getByText('Make a group').waitFor();
		await shot('07-join');
		await page.mouse.up();
		await page.locator('[data-rename]').waitFor();
		await page.keyboard.type('Pair');
		await page.keyboard.press('Enter');
		await page.waitForTimeout(400);
		same(await bar(), '[a b] [c d]', 'the bar');
		expect(
			(
				await page
					.locator('[data-group-id]')
					.first()
					.getAttribute('aria-label')
			)
				.toLowerCase()
				.includes('pair'),
			'its name was not written',
		);
	});

	await app.context.close();
};

const colors = async (name, options) => {
	const app = await open(name, options);
	const { check, page, shot, tab } = app;
	const styleOf = (locator) =>
		locator.evaluate((element) => {
			const style = getComputedStyle(element);

			return {
				background: style.backgroundColor,
				color: style.getPropertyValue('--tab-color').trim(),
			};
		});

	await check(
		'the group colours its tabs, but for one of its own',
		async () => {
			await tab('c').click({ button: 'right' });
			await page
				.getByRole('menuitem', { exact: true, name: 'Color' })
				.click();
			await page
				.getByRole('menuitemcheckbox', { name: 'Orange' })
				.click();
			await page.locator('[data-tab-id][data-color="orange"]').waitFor();
			await page.keyboard.press('Escape');
			await page.mouse.move(700, 500);
			await tab('d').click();
			await page.mouse.move(700, 500);
			await page.waitForTimeout(400);

			const group = await styleOf(page.locator('[data-group-section]'));
			const inside = await styleOf(tab('b'));
			const own = await styleOf(tab('c'));
			const out = await styleOf(tab('d'));

			await shot('colors');
			expect(group.color, 'the group has no colour');
			expect(
				!group.background.endsWith('/ 0)') &&
					group.background !== 'rgba(0, 0, 0, 0)',
				`the group has no ground: ${group.background}`,
			);
			same(inside.color, group.color, 'the colour of its tab');
			expect(own.color !== group.color, 'the colour of its own was lost');
			same(out.color, '', 'the colour of a loose tab');
		},
	);
	await app.context.close();
};

const keyboard = async () => {
	const app = await open('keyboard', { layout: 'top' });
	const { check, page, quick, tab, tabs, typing } = app;
	const isTyping = async (after) => {
		await page.waitForTimeout(500);
		expect(await typing(), `the terminal has no keyboard ${after}`);
	};

	await check('a terminal that opens takes the keyboard', async () => {
		await page
			.getByRole('button', { exact: true, name: 'New tab' })
			.click();
		await isTyping('after a new tab');
		await page.keyboard.press('Control+Shift+T');
		await page.waitForFunction(
			() => document.querySelectorAll('[role="tab"]').length === 6,
		);
		await isTyping('after the shortcut');
		await quick('New terminal');
		await isTyping('after the search');
		await quick('split');
		await isTyping('after a split');
	});
	await check('it keeps it when its own tab is pressed', async () => {
		await tabs.last().click();
		await isTyping('after a press on its tab');
		await tab('a').click();
		await isTyping('after a press on another tab');
	});
	await check('a dialog that closes gives it back', async () => {
		await page.keyboard.press('Control+,');
		await page.getByRole('dialog').waitFor();
		await page.keyboard.press('Escape');
		await page.getByRole('dialog').waitFor({ state: 'hidden' });
		await isTyping('after the settings');
	});
	await check('a name being written keeps it', async () => {
		await tab('a').getByRole('tab').dblclick();
		await page.waitForTimeout(400);
		await page.keyboard.type('zeta');
		await page.keyboard.press('Enter');
		await tab('zeta').waitFor();
	});
	await app.context.close();
};

const pane = async () => {
	const app = await open('pane', { layout: 'top' });
	const { bar, check, ghost, page, shot, tab, take } = app;

	await check('a tab taken to a pane shows where it lands', async () => {
		const frame = await page.locator('[data-pane-frame]').boundingBox();
		const from = await app.center(tab('a'));

		await take(
			tab('a'),
			frame.x + frame.width - 60 - from.x,
			frame.y + frame.height / 2 - from.y,
		);
		await page.locator('[data-zone="right"][data-current]').waitFor();
		same(await ghost.count(), 1, 'copies of the tab');
		await shot('tab-over');
		await app.drop();
		await page.waitForFunction(
			() => document.querySelectorAll('[data-pane-frame]').length === 2,
		);
		same(await bar(), '[b c] d', 'the bar');
	});
	await check('a pane is carried as a card, and steps back', async () => {
		const [first, second] = await page
			.locator('[data-pane-frame]')
			.evaluateAll((all) =>
				all.map((one) => {
					const { height, left, top, width } =
						one.getBoundingClientRect();

					return { height, width, x: left, y: top };
				}),
			);

		await page.mouse.move(first.x + 120, first.y + 12);
		await page.mouse.down();
		await page.mouse.move(
			second.x + second.width / 2,
			// over the band at the very edge, that is the one of the bar
			second.y + second.height - 90,
			{ steps: 8 },
		);
		await page.locator('[data-zone="bottom"][data-current]').waitFor();
		await shot('pane-over');
		await app.drop();
	});
	await check('out of the window, it says it goes to another', async () => {
		const from = await app.center(tab('d'));

		await take(tab('d'), 0, -from.y - 60);
		await page.getByText('Let go to open a new window').waitFor();
		await shot('tab-out');
		await page.keyboard.press('Escape');
		await app.settle();
		await page.mouse.up();
	});
	await app.context.close();
};

const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7);
const parts = {
	top: () => dragging('top', { colorScheme: 'light', layout: 'top' }),
	side: () => dragging('side', { colorScheme: 'dark', layout: 'side' }),
	narrow: () =>
		dragging('narrow', {
			layout: 'narrow',
			reducedMotion: 'reduce',
		}),
	light: () => colors('light', { colorScheme: 'light', layout: 'top' }),
	dark: () => colors('dark', { colorScheme: 'dark', layout: 'side' }),
	keyboard,
	pane,
};

try {
	const wanted = Object.entries(parts).filter(
		([part]) => !only || only.split(',').includes(part),
	);

	// each in a page of its own: a few at a time
	while (wanted.length > 0)
		await Promise.all(
			wanted.splice(0, 4).map(([part, run]) =>
				run().catch((error) =>
					results.push({
						error: String(error)
							.split('\n')
							.slice(0, 6)
							.join(' / '),
						name: part,
						ok: false,
					}),
				),
			),
		);
} finally {
	await browser.close();
}

const report = { ok: results.every(({ ok }) => ok) && problems.length === 0 };

console.log(JSON.stringify({ ...report, problems, results }, null, 2));
process.exitCode = report.ok ? 0 : 1;
