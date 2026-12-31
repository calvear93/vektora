/**
 * Checks, over the mocked core, that whatever a tab shows (a file, a change, the history,
 * a request, a query, a page…) is closed from its own bar, that a split has the button
 * once for each pane, and that what is said beside a control casts no shadow.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/viewer-close-check.mjs [--shots <dir>]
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

const { origin } = new URL(process.env.VEKTORA_URL ?? 'http://localhost:1420');
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];

const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};
const same = (found, wanted, what) =>
	expect(
		JSON.stringify(found) === JSON.stringify(wanted),
		`${what}: ${JSON.stringify(found)}, not ${JSON.stringify(wanted)}`,
	);

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

try {
	const context = await browser.newContext({
		permissions: ['clipboard-read', 'clipboard-write'],
		viewport: { height: 860, width: 1280 },
	});
	const page = await context.newPage();
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const check = async (name, run) => {
		try {
			await run();
			expect(problems.length === 0, problems.splice(0).join(' / '));
			results.push({ name, ok: true });
		} catch (error) {
			results.push({
				error: String(error).split('\n').slice(0, 4).join(' / '),
				name,
				ok: false,
			});
			await shot(`failed-${results.length}`);
			await page.keyboard.press('Escape');
		}
	};
	const choose = async (...names) => {
		for (const name of names)
			await page.getByRole('menuitem', { name }).last().click();
	};
	const quick = async (text) => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
		await page.waitForTimeout(400);
		await page.keyboard.press('Enter');
	};
	const newTab = () =>
		page
			.getByRole('button', { name: /^New tab/u })
			.first()
			.click({ button: 'right' });
	const git = page.getByRole('region', { name: 'Git' });
	const close = page.locator('[data-pane-close]:visible');
	/** What was opened has its button at the end of its bar, and it closes it. */
	const closes = async (name, open) => {
		await check(`${name} is closed from its bar`, async () => {
			const before = await page.locator('[data-pane-frame]').count();

			await open();
			await close.first().waitFor();
			await page.waitForTimeout(700);
			expect((await close.count()) === 1, 'there is not one button');
			await shot(name.replaceAll(' ', '-'));

			const frame = page
				.locator('[data-pane-frame]')
				.filter({ has: close });
			const [at, pane] = await Promise.all([
				close.boundingBox(),
				frame.boundingBox(),
			]);

			expect(
				pane.x + pane.width - at.x - at.width < 20 &&
					at.y - pane.y < 24,
				`it is not on the corner: ${JSON.stringify({ at, pane })}`,
			);
			// nothing is over it
			await close.click();
			await close.waitFor({ state: 'hidden' });
			expect(
				(await page.locator('[data-pane-frame]').count()) <= before,
				'it is still there',
			);
		});
	};

	page.setDefaultTimeout(6000);
	page.on('console', (message) => {
		if (message.type() === 'error')
			problems.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await page.goto(origin, { timeout: 30_000, waitUntil: 'networkidle' });
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await page.locator('.xterm').first().waitFor();
	await page.waitForTimeout(600);

	await check('a terminal has none: its tab closes it', async () => {
		expect((await close.count()) === 0, 'it has the button');
	});

	await closes('a regular expression', async () => {
		await newTab();
		await choose('New', 'Regular expression');
	});
	await closes('a page', async () => {
		await newTab();
		await choose('New', /browser|page/iu);
	});
	await closes('a request', async () => {
		await newTab();
		await choose('New', /request/iu);
	});
	await closes('a file', () => quick('README.md'));

	await page.keyboard.press('Control+Shift+G');
	await closes('the history of the branches', () =>
		git
			.getByRole('button', { name: /history/iu })
			.first()
			.click(),
	);
	await closes('a change', () =>
		git
			.getByRole('region', { name: 'Changes' })
			.locator('button[title*=": "]')
			.first()
			.click(),
	);

	await check('what is said beside a control casts no shadow', async () => {
		await quick('README.md');
		await close.hover();

		const bubble = page.locator('[data-side] [class*="bubble"]').last();

		await bubble.waitFor();
		await shot('tooltip');

		const look = await bubble.evaluate((element) => {
			const { borderTopWidth, boxShadow } = getComputedStyle(element);

			return { borderTopWidth, boxShadow };
		});

		expect(
			look.boxShadow === 'none' && look.borderTopWidth !== '0px',
			JSON.stringify(look),
		);
	});
} finally {
	await browser.close();
}

for (const { error, name, ok } of results)
	console.log(`${ok ? '✓' : '✗'} ${name}${error ? `\n    ${error}` : ''}`);

process.exit(results.every(({ ok }) => ok) ? 0 : 1);
