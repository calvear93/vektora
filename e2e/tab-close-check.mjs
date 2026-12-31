#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what is seen when a
 * tab closes: the one that was closed fades in its place with the others still, and only
 * then they close the gap. Beside a loose tab, beside a group, in it, and the last of
 * it; with the tabs as icons, in a column and at the top; several at once, and with less
 * motion.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/tab-close-check.mjs [--shots <dir>]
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

/** Five tabs, the second and the third of them in a group. */
const open = async (tabs, options = {}) => {
	const context = await browser.newContext({
		viewport: { height: 820, width: 1700 },
		...options,
	});
	const page = await context.newPage();

	page.setDefaultTimeout(6000);
	page.on('pageerror', (error) => problems.push(String(error)));
	page.on('console', (message) => {
		if (message.type() === 'error') problems.push(message.text());
	});
	await page.goto(`${url}?tabs=${tabs}`, { waitUntil: 'load' });
	await startTerminal(page);
	for (let count = 1; count < 5; count += 1) {
		await page.keyboard.press('Control+Shift+T');
		await page.getByRole('tab').nth(count).waitFor();
	}
	// the last terminal takes the keyboard once it is drawn, and closes a menu
	await page.waitForTimeout(400);
	await page.getByRole('tab').nth(1).click({ button: 'right' });
	await page.getByRole('menuitem', { name: 'New group' }).click();
	await page.locator('[data-rename]').waitFor();
	await page.keyboard.type('Clinic');
	await page.keyboard.press('Enter');
	await page.getByRole('button', { name: /^Clinic/u }).waitFor();
	await page.waitForTimeout(300);
	await page.getByRole('tab').nth(2).click({ button: 'right' });
	await page.getByRole('menuitem', { exact: true, name: 'Group' }).click();
	await page.getByRole('menuitem', { name: 'Add to group: Clinic' }).click();
	await page.mouse.move(700, 500);
	await page.waitForTimeout(500);

	// where each tab and each group is, on every frame from here on
	await page.evaluate(() => {
		const list = document.querySelector('[role=tablist]');

		globalThis.watch_ = () => {
			const frames = [];
			const from = performance.now();
			const next = () => {
				const places = {};

				for (const one of list.querySelectorAll(
					'[data-tab-id], [data-group-section]',
				)) {
					const { x, y } = one.getBoundingClientRect();

					places[one.dataset.tabId ?? one.dataset.groupSection] = [
						Math.round(x),
						Math.round(y),
					];
				}
				frames.push({
					at: performance.now() - from,
					ghosts: list.querySelectorAll('[inert]').length,
					places,
					faded: Math.min(
						1,
						...[...list.querySelectorAll('[inert]')].map((one) =>
							Number(getComputedStyle(one).opacity),
						),
					),
				});
				if (performance.now() - from < 700) requestAnimationFrame(next);
			};

			next();
			globalThis.frames_ = frames;
		};
	});

	return { context, page };
};

const ids = (page) =>
	page
		.locator('[role=tablist] [data-tab-id]')
		.evaluateAll((all) => all.map((one) => one.dataset.tabId));

/** Closes tabs with the middle button and tells how all went, frame by frame. */
const close = async (page, tabs) => {
	await page.evaluate((all) => {
		globalThis.watch_();
		for (const id of all)
			document
				.querySelector(`[data-tab-id="${id}"] [role=tab]`)
				.dispatchEvent(
					new MouseEvent('auxclick', { bubbles: true, button: 1 }),
				);
	}, tabs);
	await page.waitForTimeout(800);

	return page.evaluate(() => globalThis.frames_);
};

/** The others are still while it fades, and then go to their places without a jump. */
const twoSteps = (frames, closed) => {
	const [first] = frames;
	const last = frames.at(-1);
	const shown = frames.filter(({ ghosts }) => ghosts > 0);

	expect(shown.length > 3, `it was seen leaving in ${shown.length} frames`);
	expect(last.ghosts === 0, 'what left is still there');
	for (const id of closed)
		expect(!(id in last.places), 'the one closed is still there');

	const others = Object.keys(last.places);
	const fading = shown.filter(({ faded }) => faded > 0.1);

	for (const { places } of fading)
		for (const id of others)
			expect(
				String(places[id]) === String(first.places[id]),
				`one moved while the other was fading: ${first.places[id]} → ${places[id]}`,
			);

	// each one goes only one way
	for (const id of others)
		for (const axis of [0, 1]) {
			const way = Math.sign(
				last.places[id][axis] - first.places[id][axis],
			);
			let before = first.places[id][axis];

			for (const { places } of frames) {
				const step = places[id][axis] - before;

				expect(
					step === 0 || Math.sign(step) === way,
					`one went back: ${before} → ${places[id][axis]}`,
				);
				before = places[id][axis];
			}
		}
};

const suite = async (tabs) => {
	const { context, page } = await open(tabs);
	const check = async (name, run) => {
		try {
			await run();
			results.push({ name: `${tabs}: ${name}`, ok: true });
		} catch (error) {
			results.push({
				error: String(error).split('\n')[0],
				name: `${tabs}: ${name}`,
				ok: false,
			});
		}
	};
	const all = await ids(page);

	await check('the middle button says what it will close', async () => {
		const tab = page.getByRole('tab').first();
		const box = await tab.boundingBox();

		await page.mouse.move(box.x + 14, box.y + box.height / 2);
		await page.mouse.down({ button: 'middle' });
		await page.locator('[data-closing]').waitFor();
		if (shots)
			await page.screenshot({ path: join(shots, `${tabs}-0-press.png`) });
		// let go somewhere else, it closes nothing
		await page.mouse.move(700, 500);
		await page.mouse.up({ button: 'middle' });
		await page.locator('[data-closing]').waitFor({ state: 'detached' });
		expect((await ids(page)).length === 5, 'it closed');
		await page.waitForTimeout(400);
	});

	if (shots) {
		// slowly, to see each step of it beside the group
		await page.evaluate((id) => {
			const slow = Element.prototype.animate;

			Element.prototype.animate = function (frames, options) {
				const running = slow.call(this, frames, options);

				running.playbackRate = 0.15;

				return running;
			};
			document
				.querySelector(`[data-tab-id="${id}"] [role=tab]`)
				.dispatchEvent(
					new MouseEvent('auxclick', { bubbles: true, button: 1 }),
				);
			// it is drawn a moment after it is asked for
			setTimeout(() => {
				Element.prototype.animate = slow;
			}, 100);
		}, all[0]);
		for (const step of [1, 2, 3]) {
			await page.waitForTimeout(400);
			await page.screenshot({
				path: join(shots, `${tabs}-${step}-beside-group.png`),
			});
		}
		await page.waitForTimeout(1500);
	} else
		await check('beside a group', async () =>
			twoSteps(await close(page, [all[0]]), [all[0]]),
		);

	await check('in a group', async () =>
		twoSteps(await close(page, [all[1]]), [all[1]]),
	);
	await check('the last of its group, which goes with it', async () => {
		twoSteps(await close(page, [all[2]]), [all[2]]);
		expect(
			(await page.locator('[data-group-section]').count()) === 0,
			'its group stayed',
		);
	});
	await check('the current one, beside a loose tab', async () => {
		await page.locator(`[data-tab-id="${all[4]}"] [role=tab]`).click();
		await page.mouse.move(700, 500);
		await page.waitForTimeout(300);
		twoSteps(await close(page, [all[4]]), [all[4]]);
		expect(
			(await page
				.locator('[role=tablist] [data-active]')
				.getAttribute('data-tab-id')) === all[3],
			'no other is current',
		);
	});
	await check('several at once', async () => {
		for (let count = 1; count < 4; count += 1) {
			await page.keyboard.press('Control+Shift+T');
			await page.getByRole('tab').nth(count).waitFor();
		}
		await page.waitForTimeout(400);

		const now = await ids(page);

		twoSteps(await close(page, [now[0], now[2]]), [now[0], now[2]]);
		expect((await ids(page)).length === 2, 'not all of them closed');
	});
	await context.close();
};

const still = async () => {
	const { context, page } = await open('rail', { reducedMotion: 'reduce' });
	const [first] = await ids(page);
	const frames = await close(page, [first]);
	const places = new Set(
		frames.map((frame) => JSON.stringify(Object.values(frame.places))),
	);

	// with it, and without it: nothing in between
	results.push({
		name: 'with less motion it fades, and nothing travels',
		ok: places.size <= 3 && frames.at(-1).ghosts === 0,
		...(places.size > 3 && { error: `${places.size} places` }),
	});
	await context.close();
};

try {
	await Promise.all([suite('rail'), suite('side'), suite('top'), still()]);
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exitCode = failed.length + problems.length > 0 ? 1 : 0;
