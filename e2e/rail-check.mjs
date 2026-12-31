#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the rail of icons:
 * the tabs told apart with no names, the names coming out over the content with nothing
 * beside them moving, the keyboard, a rail kept open, the views it opens, a tab dragged
 * in it, and who had the tabs somewhere else being given it once, with the way back.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/rail-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { goToSetting, leaveSettings, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const url = process.env.VEKTORA_URL ?? 'http://localhost:1420';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];
const problems = [];
const results = [];

if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

const open = async (scheme, search = '', options = {}) => {
	const context = await browser.newContext({
		colorScheme: scheme,
		viewport: { height: 820, width: 1280 },
		...options,
	});
	const page = await context.newPage();

	page.setDefaultTimeout(6000);
	page.on('pageerror', (error) => problems.push(String(error)));
	page.on('console', (message) => {
		if (message.type() === 'error') problems.push(message.text());
	});
	await page.goto(`${url}${search}`, { waitUntil: 'load' });

	return {
		context,
		page,
		rail: page.getByRole('complementary', { name: 'Tabs and tools' }),
	};
};
const shot = async (page, name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};
const check = async (page, name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		await shot(page, `failed-${results.length}`);
		results.push({
			error: String(error).split('\n').slice(0, 4).join(' '),
			name,
			ok: false,
		});
	}
};
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};
const widthOf = async (locator) => (await locator.boundingBox()).width;
const quick = async (page, text) => {
	await page.getByRole('button', { name: 'Search or run a command' }).click();
	await page.getByRole('combobox', { name: 'Search' }).fill(text);
	await page.keyboard.press('Enter');
};
/** Out of the rail, for it to close. */
const leave = async (page) => {
	await page.mouse.move(700, 400);
	await page.waitForTimeout(550);
};

/** Tabs of each kind, two of them in a group, and an agent at work. */
const fill = async ({ page }) => {
	await startTerminal(page);
	await quick(page, 'Settings: Harnesses');
	await page.getByLabel('New folder', { exact: true }).fill('~/harnesses');
	await page.getByRole('button', { exact: true, name: 'Add' }).click();
	await page.getByRole('button', { name: 'Remove ~/harnesses' }).waitFor();
	await leaveSettings(page);

	const add = page.getByRole('button', { exact: true, name: 'New tab' });

	await add.click();
	await add.click();
	await page.getByRole('tab').nth(2).waitFor();
	await page.getByRole('tab').nth(1).click({ button: 'right' });
	await page.getByRole('menuitem', { name: 'New group' }).click();
	await page.locator('[data-rename]').waitFor();
	await page.keyboard.type('Ficha clínica');
	await page.keyboard.press('Enter');
	await page.getByRole('button', { name: /^Ficha clínica/u }).waitFor();
	await page.waitForTimeout(300);
	await page.getByRole('tab').nth(2).click({ button: 'right' });
	await page.getByRole('menuitem', { exact: true, name: 'Group' }).click();
	await page
		.getByRole('menuitem', { name: 'Add to group: Ficha clínica' })
		.click();
	await quick(page, 'Start Incidents');
	await page.getByRole('tab').nth(3).waitFor();
	await leave(page);
};

const looks = async (scheme) => {
	const view = await open(scheme);
	const { context, page, rail } = view;
	const of = (name) => `${scheme}: ${name}`;
	const inner = rail.locator('> div').first();

	await fill(view);

	await check(
		page,
		of('closed, it is icons, and it says what is what'),
		async () => {
			expect((await widthOf(rail)) === 64, 'it is not of its width');
			expect((await widthOf(inner)) === 64, 'it did not close');
			expect(
				(await page
					.getByRole('tab', { name: /pwsh|PowerShell/u })
					.count()) > 0,
				'a tab has no name for who cannot see it',
			);
			await shot(page, `${scheme}-1-closed`);
		},
	);

	await check(
		page,
		of('it opens over the content, which stays'),
		async () => {
			const main = page.locator('main');
			const before = await main.boundingBox();

			await page.evaluate(() => {
				globalThis.frames_ = [];
				let last = performance.now();
				const next = (now) => {
					globalThis.frames_.push(now - last);
					last = now;
					requestAnimationFrame(next);
				};

				requestAnimationFrame(next);
			});
			await page.mouse.move(28, 200);
			await page.waitForTimeout(120);
			expect((await widthOf(inner)) === 64, 'it opened with no wait');
			await page.waitForTimeout(550);
			expect((await widthOf(inner)) === 248, 'it did not open');
			await shot(page, `${scheme}-2-open`);

			const after = await main.boundingBox();

			expect(
				before.x === after.x && before.width === after.width,
				'the content moved',
			);
			await leave(page);
			expect((await widthOf(inner)) === 64, 'it stayed open');

			const slowest = Math.max(
				...(await page.evaluate(() => globalThis.frames_)).slice(2),
			);

			expect(slowest < 100, `a frame took ${Math.round(slowest)} ms`);
		},
	);

	await check(page, of('passing over it opens nothing'), async () => {
		await page.mouse.move(28, 300);
		await page.waitForTimeout(90);
		await page.mouse.move(600, 300);
		await page.waitForTimeout(400);
		expect((await widthOf(inner)) === 64, 'it opened');
	});

	await check(page, of('the views open and close from it'), async () => {
		const files = rail.getByRole('button', { exact: true, name: 'Files' });

		await files.click();
		await page.getByRole('tree').first().waitFor();
		expect(
			(await files.getAttribute('aria-pressed')) === 'true',
			'it does not say it is open',
		);
		await leave(page);
		await shot(page, `${scheme}-3-files`);
		await rail.getByRole('button', { name: /^Git/u }).click();
		await page.locator('[data-open] section[data-view="git"]').waitFor();
		await leave(page);
		await shot(page, `${scheme}-4-git`);
		await rail.getByRole('button', { name: /^Git/u }).click();
		await page
			.locator('aside:not([data-open]) section[data-view="git"]')
			.waitFor({ state: 'attached' });
		await leave(page);
	});

	return view;
};

const uses = async () => {
	const { context, page, rail } = await looks('dark');
	const inner = rail.locator('> div').first();

	await check(
		page,
		'the keyboard opens it, and Escape closes it',
		async () => {
			await page.getByRole('tab').first().focus();
			await page.keyboard.press('Tab');
			await page.waitForTimeout(400);
			expect((await widthOf(inner)) === 248, 'it did not open');
			// first the card of what has the keyboard, then the rail
			await page.keyboard.press('Escape');
			await page.waitForTimeout(200);
			await page.keyboard.press('Escape');
			await page.waitForTimeout(400);
			expect((await widthOf(inner)) === 64, 'it did not close');
		},
	);

	await check(page, 'a tab is dragged in it', async () => {
		const names = () =>
			page
				.getByRole('tab')
				.evaluateAll((all) =>
					all.map(
						(one) => one.closest('[data-tab-id]').dataset.tabId,
					),
				);
		const [first] = await names();
		const from = await page.getByRole('tab').first().boundingBox();
		const to = await page.getByRole('tab').last().boundingBox();

		await page.mouse.move(from.x + 18, from.y + 18);
		await page.mouse.down();
		await page.mouse.move(from.x + 20, from.y + 40, { steps: 4 });
		await page.mouse.move(to.x + 18, to.y + 34, { steps: 8 });
		await page.waitForTimeout(200);
		await shot(page, 'dark-5-drag');
		await page.mouse.up();
		await page.waitForTimeout(400);
		expect(
			(await names()).at(-1) === first,
			'it is not where it was dropped',
		);
		await leave(page);
	});

	await check(page, 'no two tabs have the same letters', async () => {
		const marks = () =>
			page.locator('[data-tab-id] [data-monogram]').allInnerTexts();
		const before = await marks();

		expect(before.length > 1, `there are ${before.length}`);
		expect(new Set(before).size === before.length, before.join());

		// what is named after the name the person gives it is told by that name; a key
		// ends the wait in which its terminal takes the keyboard back
		await page.keyboard.press('Shift');
		await page.getByRole('tab').first().focus();
		await page.keyboard.press('F2');
		await page.locator('[data-rename]').waitFor();
		await page.keyboard.press('Control+A');
		await page.keyboard.type('Frontend');
		await page.keyboard.press('Enter');
		await page.waitForTimeout(300);

		const after = await marks();

		expect(after[0] === 'Fe', `it is ${after[0]}`);
		expect(
			after.slice(1).join() === before.slice(1).join(),
			`the others went from ${before.join()} to ${after.join()}`,
		);
		await leave(page);
		await shot(page, 'letters');
	});

	await check(page, 'a group is as wide as a tab', async () => {
		const sizes = () =>
			page.evaluate(() => {
				const of = (selector) => {
					const { height, left, width } = document
						.querySelector(selector)
						.getBoundingClientRect();

					return [left, width, height];
				};

				return {
					group: of('[data-group-section]').slice(0, 2),
					loose: of('[role=tablist] > [data-tab-id]'),
					name: of('[data-group-id]'),
				};
			});
		const { group, loose, name } = await sizes();

		expect(
			String(name) === String(loose) &&
				String(group) === String(loose.slice(0, 2)),
			`${JSON.stringify({ group, loose, name })}`,
		);
	});

	await check(page, 'the parts of the window can be islands', async () => {
		await quick(page, 'Settings: Appearance');
		await goToSetting(page, 'appearance/window');
		await page.getByRole('radio', { name: 'Islands' }).click();
		await page.keyboard.press('Escape');
		await rail.getByRole('button', { exact: true, name: 'Files' }).click();
		await leave(page);
		await shot(page, 'dark-7-islands');

		const main = await page.locator('main').boundingBox();
		const files = await page
			.locator('aside:has([data-view="files"])')
			.boundingBox();

		expect(main.x - (files.x + files.width) === 8, 'there is no gap');
	});

	await check(page, 'nothing keeps it open but the pointer', async () => {
		expect(
			(await page
				.getByRole('button', { name: /names open|only the icons/iu })
				.count()) === 0,
			'its button is still there',
		);
	});
	await check(page, 'told not to, it does not open', async () => {
		await quick(page, 'Settings: Tabs');
		await goToSetting(page, 'tabs/layout');
		await page
			.getByRole('switch', { name: 'Expand the icon bar on hover' })
			.uncheck();
		await shot(page, 'dark-8-setting');
		await leaveSettings(page);
		await page.mouse.move(28, 300);
		await page.waitForTimeout(600);
		expect((await widthOf(inner)) === 64, 'it opened');
	});

	const cards = page.locator('[data-tab-card]:visible');
	const tab = (at) => page.getByRole('tab').nth(at);

	await check(page, 'each tab shows its card, one at a time', async () => {
		await tab(0).hover();
		await cards.first().waitFor({ timeout: 700 });
		await page.waitForTimeout(250);
		await shot(page, 'dark-9-card');

		const first = await cards.first().getAttribute('data-tab-card');

		await tab(1).hover();
		// the one before fades as the next comes: it is gone once that is over
		await page.waitForTimeout(350);
		expect((await cards.count()) === 1, `${await cards.count()} are open`);
		expect(
			(await cards.first().getAttribute('data-tab-card')) !== first,
			'it is still the one of the tab before',
		);
		await page.mouse.move(700, 500);
		await cards.first().waitFor({ state: 'detached' });
	});
	await check(
		page,
		'from its card a tab is gone to, and closed',
		async () => {
			const count = await page.getByRole('tab').count();
			const last = page
				.locator('[role="tab"][aria-selected="false"]')
				.last();
			const id = await last.evaluate(
				(one) => one.closest('[data-tab-id]').dataset.tabId,
			);
			const mine = page.locator(`[data-tab-id="${id}"] [role="tab"]`);

			await mine.hover();
			await cards.getByRole('button', { name: 'Go to it' }).click();
			expect(
				(await mine.getAttribute('aria-selected')) === 'true',
				'it did not go',
			);
			await leave(page);
			await mine.hover();
			await cards.getByRole('button', { name: 'Close' }).click();
			// an agent runs in it: it asks, as it does from anywhere else
			await page.getByRole('button', { name: 'Close the tab' }).click();
			await page.waitForTimeout(700);
			expect(
				(await page.getByRole('tab').count()) === count - 1,
				'it is there',
			);
		},
	);
	await check(page, 'the keyboard shows the card too', async () => {
		await leave(page);
		await page.keyboard.press('Shift');
		await tab(0).focus();
		await page.waitForTimeout(300);
		expect((await cards.count()) === 0, 'a focus given back opened it');
		// past what the tab has after its name, to the next one
		for (let tries = 0; tries < 6; tries += 1) {
			await page.keyboard.press('Tab');
			if (
				await page.evaluate(
					() => document.activeElement?.role === 'tab',
				)
			)
				break;
		}
		await page.waitForTimeout(300);
		await shot(page, 'dark-11-keyboard');
		await cards.first().waitFor();
		await page.keyboard.press('Escape');
		await cards.first().waitFor({ state: 'detached' });
		expect((await widthOf(inner)) === 64, 'the rail opened');
	});
	await context.close();
};

const light = async () => (await looks('light')).context.close();

const given = async () => {
	const { context, page, rail } = await open('light', '/?before=top');
	const offer = page.getByRole('region', { name: 'A quieter side bar' });

	await check(
		page,
		'who had the tabs at the top is given it, once',
		async () => {
			await offer.waitFor();
			await rail.waitFor();
			await page.waitForTimeout(400);
			await shot(page, 'offer');
			await page
				.getByRole('button', { name: 'Put it back as it was' })
				.click();
			await rail.waitFor({ state: 'detached' });
			expect((await offer.count()) === 0, 'it is still offered');
			await page.getByRole('button', { name: 'Right bar' }).waitFor();
		},
	);
	await context.close();

	const fresh = await open('light');

	await check(fresh.page, 'who is new is told nothing', async () => {
		await fresh.rail.waitFor();
		await fresh.page.waitForTimeout(300);
		expect(
			(await fresh.page
				.getByRole('region', { name: 'A quieter side bar' })
				.count()) === 0,
			'it was offered',
		);
	});
	await fresh.context.close();
};

try {
	await Promise.all([uses(), light(), given()]);
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exitCode = failed.length + problems.length > 0 ? 1 : 0;
