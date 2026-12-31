#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the look of the
 * tabs: the card that tells of a tab when the pointer rests on it, its colour as a
 * wash and an edge (an accent, or any colour chosen), and the mark of a plain
 * terminal whose program asks for the person while they look at another tab. The
 * core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL='http://localhost:1437/?tabs=side' node e2e/tabs-look-check.mjs [--shots <dir>]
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

const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 6).join(' / '),
			name,
			ok: false,
		});
	}
};

const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

try {
	const page = await browser.newPage({
		viewport: { height: 780, width: 1240 },
	});
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const quick = async (text) => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
		await page.keyboard.press('Enter');
	};
	const tabs = page.getByRole('tab');
	const tab = (index) => page.locator('[data-tab-id]').nth(index);
	const look = (index) =>
		tab(index).evaluate((element) => {
			const style = getComputedStyle(element);

			return {
				background: style.backgroundColor,
				border: style.borderTopColor,
				color: element.dataset.color,
				line: getComputedStyle(element, '::before').content,
				own: element.style.getPropertyValue('--tab-color'),
			};
		});
	const menuOf = async (index) => {
		await tabs.nth(index).click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Rename' }).waitFor();
	};
	/** The colours of a tab are behind their own row of its menu. */
	const colorsOf = async (index) => {
		await menuOf(index);
		await page
			.getByRole('menuitem', { exact: true, name: 'Color' })
			.click();
	};

	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await page.goto(url, { waitUntil: 'networkidle' });
	await page.evaluate(() => document.fonts.ready);
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await tabs.first().waitFor();
	await page.getByRole('button', { exact: true, name: 'New tab' }).click();
	await page.waitForFunction(
		() => document.querySelectorAll('[role="tab"]').length === 2,
	);

	await check(
		'the card of a tab tells what it runs, where and how',
		async () => {
			// looked at once, a terminal has said where it is
			await tabs.first().click();
			await page.waitForTimeout(900);
			// a press puts the card aside until the pointer comes again
			await page.mouse.move(700, 500);
			await tabs.first().hover();

			const card = page.locator('[data-tab-card]');

			await card.waitFor();
			await card.getByText('~/projects/api').waitFor();
			await card.getByText('Running').waitFor();
			await card.getByText(/main/u).waitFor();
			await shot('01-tab-card');
			// it is the card that tells, not a tip of the browser
			expect(
				(await tabs.first().getAttribute('title')) === null,
				'the tab still has a tip of its own',
			);
			await page.mouse.move(600, 400);
			await card.waitFor({ state: 'hidden' });
		},
	);

	await check('a colour is a wash and an edge, not a line', async () => {
		const plain = await look(0);

		await colorsOf(0);
		await page.getByRole('menuitemcheckbox', { name: 'Green' }).click();
		await page.locator('[data-tab-id][data-color="green"]').waitFor();
		await page.mouse.move(600, 400);
		await page.waitForTimeout(400);

		const green = await look(0);

		await shot('02-tab-green');
		expect(green.line === 'none', `a line is drawn: ${green.line}`);
		expect(
			green.background !== plain.background &&
				green.background !== 'rgba(0, 0, 0, 0)',
			`no wash: ${green.background}`,
		);
		expect(green.border !== plain.border, `no edge: ${green.border}`);
	});

	await check(
		'any colour can be chosen, by its code or a palette',
		async () => {
			await colorsOf(0);
			await page
				.getByRole('menuitemcheckbox', { name: 'Other color…' })
				.click();

			const form = page.getByRole('dialog', { name: 'Choose a color' });

			await form.waitFor();
			// what is not a colour is not taken
			await form.getByLabel('Color code').fill('orange');
			await form.getByText('Six digits, as #3b82f6.').waitFor();
			await form.getByRole('button', { name: '#ec4899' }).click();
			expect(
				(await form.getByLabel('Color code').inputValue()) ===
					'#ec4899',
				'the palette does not set the code',
			);
			await form.getByLabel('Color code').fill('FF6600');
			await shot('03-color-dialog');
			await form.getByRole('button', { name: 'Use this color' }).click();
			await form.waitFor({ state: 'hidden' });
			await page.mouse.move(600, 400);
			await page.waitForTimeout(400);

			const chosen = await look(0);

			await shot('04-tab-any-color');
			expect(
				chosen.color === 'custom' && chosen.own === '#ff6600',
				`the tab has ${JSON.stringify(chosen)}`,
			);
			expect(
				chosen.line === 'none' && chosen.border === 'rgb(255, 102, 0)',
				`the edge of the open tab is ${chosen.border}`,
			);
		},
	);

	await check(
		'a program that asks for you marks its tab while you look elsewhere',
		async () => {
			const mark = tab(0).getByRole('img', {
				name: 'Waits for your answer',
			});

			// looked at, a notice marks nothing
			await tabs.first().click();
			await page.locator('.xterm').first().click();
			await page.keyboard.type('notify here');
			await page.keyboard.press('Enter');
			await page.waitForTimeout(600);
			expect(
				(await mark.count()) === 0,
				'a tab that is looked at is marked',
			);

			await page.keyboard.type('later Build needs an answer');
			await page.keyboard.press('Enter');
			await tabs.nth(1).click();
			await mark.waitFor();
			await shot('05-tab-marked');
			await tabs.first().hover();
			await page
				.locator('[data-tab-card]')
				.getByText('Needs you', { exact: true })
				.waitFor();
			await shot('06-card-marked');
			// looking at it ends it
			await tabs.first().click();
			await mark.waitFor({ state: 'hidden' });
		},
	);
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
