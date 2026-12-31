#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the hints of the whole
 * app: it rests the pointer on every control of every view, and no control may have two
 * hints at once, nor be an icon alone that says nothing, nor have its hint over itself or
 * out of the window. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/tooltips-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { quickOpen, startAgent, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const url = process.env.VEKTORA_URL ?? 'http://localhost:1420';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

/** Marks what can be pointed at and is in sight, once for each kind of control. */
const mark = () => {
	const seen = new Set();
	const all = [];

	for (const node of document.querySelectorAll(
		'button, a[href], [role="tab"], [title], [data-hinted] > :first-child',
	)) {
		const box = node.getBoundingClientRect();
		const x = box.x + box.width / 2;
		const y = box.y + box.height / 2;

		if (box.width < 4 || box.height < 4 || node.closest('[inert]'))
			continue;

		const top = document.elementFromPoint(x, y);

		if (!top || !(node.contains(top) || top.contains(node))) continue;

		// what is read of it, but for what is only for who cannot see
		const label =
			node.getAttribute('aria-label') ||
			node.getAttribute('title') ||
			node.textContent.trim();
		// the button of a row that is not there yet is off, and out of sight
		if (node.disabled && !node.checkVisibility({ opacityProperty: true }))
			continue;
		// an empty cell has nothing to tell
		if (!label && !node.querySelector('svg, img')) continue;

		const key = `${node.className}|${node.closest('aside, header, footer, nav, [role="dialog"], main')?.className}|${label.replaceAll(/\d+/gu, '#')}`;

		if (seen.has(key)) continue;
		seen.add(key);


		node.dataset.audit = String(all.length);
		all.push({ label: label.slice(0, 70) });
	}

	return all;
};

/** Whether a control says in words what it is, as it is seen now. */
const isWritten = (index) => {
	const node = document.querySelector(`[data-audit="${index}"]`);

	if (!node || node.matches('input, textarea, select')) return true;

	const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);

	while (texts.nextNode()) {
		const range = document.createRange();
		const { parentElement } = texts.currentNode;

		range.selectNodeContents(texts.currentNode);

		const { height, width } = range.getBoundingClientRect();
		// one with no box of its own is as large as what it says
		const held = parentElement.getBoundingClientRect().width || width;

		if (
			width > 3 &&
			height > 3 &&
			held > 3 &&
			getComputedStyle(parentElement).opacity !== '0'
		)
			return true;
	}

	return false;
};

/** The hints in sight, whichever draws them, and how they sit by what they are about. */
const hints = (index) => {
	const node = document.querySelector(`[data-audit="${index}"]`);
	const box = node?.getBoundingClientRect();
	const cards = [...document.querySelectorAll('[aria-details]')].map((link) =>
		document.getElementById(link.getAttribute('aria-details')),
	);

	return [
		...document.querySelectorAll('[data-title-hint], [data-opened-by]'),
		...cards,
	]
		.filter((one) => one && !('leaving' in one.dataset))
		.filter((one) => getComputedStyle(one).display !== 'none')
		.map((one) => {
			const bubble = one.firstElementChild.getBoundingClientRect();

			return {
				isOut:
					bubble.left < 0 ||
					bubble.top < 0 ||
					bubble.right > innerWidth + 1 ||
					bubble.bottom > innerHeight + 1,
				isOver:
					box &&
					!cards.includes(one) &&
					box.height < 80 &&
					Math.min(bubble.right, box.right) -
						Math.max(bubble.left, box.left) >
						2 &&
					Math.min(bubble.bottom, box.bottom) -
						Math.max(bubble.top, box.top) >
						4,
				text: one.textContent.trim().slice(0, 90),
			};
		});
};

const audit = async (name, prepare, options = {}) => {
	const context = await browser.newContext({
		viewport: { height: 860, width: 1440 },
	});
	const page = await context.newPage();
	const faults = [];
	let count = 0;

	try {
		page.setDefaultTimeout(9000);
		await page.goto(`${url}${options.query ?? ''}`, {
			// several are opened at once, and the dev server sends 1,500 files to each
			timeout: 40_000,
			waitUntil: 'networkidle',
		});
		await prepare(page);
		await page.waitForTimeout(500);

		const all = await page.evaluate(mark);

		count = all.length;
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });

		for (const [index, { label }] of all.entries()) {
			// where it is now: what is beside it may have grown since
			const box = await page.evaluate((one) => {
				const { height, width, x, y } =
					document
						.querySelector(`[data-audit="${one}"]`)
						?.getBoundingClientRect() ?? {};

				return width && { x: x + width / 2, y: y + height / 2 };
			}, index);

			if (!box) continue;

			await page.mouse.move(box.x, box.y);
			await page.waitForTimeout(options.wait ?? 560);

			const shown = await page.evaluate(hints, index);
			const isGone = !(await page
				.locator(`[data-audit="${index}"]`)
				.count());

			if (isGone) continue;
			if (shown.length > 1) {
				faults.push(
					`TWO «${label}»: ${shown.map(({ text }) => text).join(' + ')}`,
				);
				if (shots)
					await page.screenshot({
						path: join(shots, `${name}-two-${index}.png`),
					});
			}
			if (shown.length === 0 && !(await page.evaluate(isWritten, index)))
				faults.push(`NONE «${label}»`);
			for (const { isOut, isOver, text } of shown) {
				if (isOut) faults.push(`OUT «${label}»: ${text}`);
				if (isOver) faults.push(`OVER «${label}»: ${text}`);
				if ((isOut || isOver) && shots)
					await page.screenshot({
						path: join(shots, `${name}-place-${index}.png`),
					});
			}
		}
	} catch (error) {
		faults.push(String(error).split('\n').slice(0, 3).join(' / '));
	} finally {
		await context.close();
	}
	results.push({ controls: count, faults, name, ok: faults.length === 0 });
};

const view = (name) => async (page) => {
	await startTerminal(page);
	await page
		.getByRole('button', { name: new RegExp(`^${name}`, 'u') })
		.first()
		.click();
};
const open = (text) => async (page) => {
	await startTerminal(page);
	await page.keyboard.press('Control+P');
	await page.getByRole('combobox').fill(text);
	await page.getByRole('option', { name: text }).first().waitFor();
	await page.keyboard.press('Enter');
	await page.waitForTimeout(900);
};
const PLACES = [
	['home', () => Promise.resolve()],
	['terminal', startTerminal],
	['side', startTerminal, { query: '/?tabs=side' }],
	['top', startTerminal, { query: '/?tabs=top' }],
	['agent', startAgent],
	['files', view('Files')],
	['git', view('Git')],
	['http', view('HTTP')],
	['databases', view('Data')],
	['flows', view('Flows')],
	[
		'agents',
		async (page) => {
			await startAgent(page);
			await page.getByRole('button', { exact: true, name: 'New' }).click();
			await page.getByRole('dialog', { name: 'Agents' }).waitFor();
		},
	],
	[
		'request',
		async (page) => {
			await startTerminal(page);
			await page.keyboard.press('Control+Shift+H');
			await page
				.getByRole('treeitem')
				.filter({ hasText: 'GET' })
				.first()
				.dblclick();
			await page.waitForTimeout(700);
		},
	],
	[
		'changes',
		async (page) => {
			await startTerminal(page);
			await page.keyboard.press('Control+Shift+G');
			await page.getByText('routes.ts').first().click();
			await page.waitForTimeout(900);
		},
	],
	['markdown', open('guide.md')],
	['csv', open('team.csv')],
	['code', open('routes.ts')],
	[
		'settings',
		async (page) => {
			await startTerminal(page);
			await quickOpen(page, 'Settings: Harnesses');
		},
	],
];
const only = process.argv.indexOf('--only');
const wanted =
	only === -1
		? PLACES
		: PLACES.filter(([name]) =>
				process.argv[only + 1].split(',').includes(name),
			);
const queue = [...wanted];

await Promise.all(
	Array.from({ length: 5 }, async () => {
		for (let one = queue.shift(); one; one = queue.shift())
			await audit(...one);
	}),
);
await browser.close();

console.log(JSON.stringify({ results }, null, 2));
if (results.some(({ ok }) => !ok)) process.exit(1);
