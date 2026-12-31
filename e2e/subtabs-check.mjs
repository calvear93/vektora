#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that the files
 * open under the tab whose tree they came from, that they follow it, fold and come
 * out; and that the column of the tabs and the columns of a table take the width they
 * are dragged to.
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/subtabs-check.mjs [--shots <dir>]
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
	const context = await browser.newContext({
		locale: 'en-US',
		viewport: { height: 780, width: 1240 },
	});
	const page = await context.newPage();
	const tabs = page.getByRole('tab');
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	page.setDefaultTimeout(6000);
	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	/** The names on the bar, a file under a tab after a `>`. */
	const bar = () =>
		page
			.locator('[data-tab-id]')
			.evaluateAll((all) =>
				all
					.map(
						(tab) =>
							(tab.dataset.nested === undefined ? '' : '>') +
							tab
								.querySelector('[class*="tabTitle"]')
								.textContent.trim(),
					)
					.join('|'),
			);
	const is = async (wanted, what) => {
		await page.waitForTimeout(350);

		const now = await bar();

		expect(wanted.test(now), `${what}: ${now}`);
	};
	const openFile = async (name) => {
		await page.keyboard.press('Control+P');
		await page.getByRole('combobox').fill(name);
		await page.getByRole('option', { name }).first().waitFor();
		await page.keyboard.press('Enter');
		await page
			.locator('[data-tab-id][data-active]', { hasText: name })
			.waitFor();
	};
	const drag = async (from, to) => {
		await page.mouse.move(from.x, from.y);
		await page.mouse.down();
		await page.mouse.move(to.x, to.y, { steps: 10 });
		await page.mouse.up();
	};
	const middle = async (locator) => {
		const box = await locator.boundingBox();

		return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
	};
	const file = (name) => page.locator('[data-nested]', { hasText: name });
	/** Where a tab and a file under it are, and what ties the file to it. */
	const tied = (view) =>
		view.locator('[data-tab-id]').evaluateAll((all) => {
			const place = (tab) => ({
				line:
					getComputedStyle(tab, '::after').content !== 'none' &&
					getComputedStyle(tab, '::after').display !== 'none' &&
					getComputedStyle(tab, '::after').borderLeftWidth !== '0px',
				x: Math.round(tab.getBoundingClientRect().x),
			});
			const file = all.find((tab) => tab.dataset.nested !== undefined);
			const owner = all.find((tab) =>
				tab.querySelector(':scope > [aria-expanded]'),
			);
			const count = owner?.querySelector(':scope > [aria-expanded]');

			return {
				count: Boolean(count?.getClientRects().length),
				file: file && place(file),
				owner: owner && place(owner),
			};
		});

	await page.goto(url, { waitUntil: 'networkidle' });
	await startTerminal(page);
	await page
		.getByRole('button', { exact: true, name: 'New tab' })
		.first()
		.click();
	await page.waitForTimeout(300);
	await tabs.first().click();

	await check('files open under the tab they came from', async () => {
		await openFile('guide.md');
		await openFile('routes.ts');
		await is(/^[^>|]+\|>guide\.md\|>routes\.ts\|[^>|]+$/u, 'the order');

		const [head, first] = [
			await tabs.first().boundingBox(),
			await file('guide.md').boundingBox(),
		];

		expect(first.x > head.x + 8, 'a file is not set in');
		await shot('01-side');
	});

	await check('they fold away, all but the open one', async () => {
		const fold = page.locator('[data-tab-id] > button[aria-expanded]');

		await fold.click();
		await is(/^[^>|]+\|>routes\.ts\|[^>|]+$/u, 'folded');
		await fold.click();
		await is(/>guide\.md\|>routes\.ts/u, 'shown again');
	});

	await check('they go where their tab is dragged', async () => {
		const last = await page.locator('[data-tab-id]').last().boundingBox();

		await drag(await middle(tabs.first()), {
			x: last.x + 40,
			y: last.y + last.height + 30,
		});
		await is(/^[^>|]+\|[^>|]+\|>guide\.md\|>routes\.ts$/u, 'dragged');
	});

	await check('one comes out of its tab, and goes back in', async () => {
		await file('routes.ts').click({ button: 'right' });
		await page
			.getByRole('menuitem', { exact: true, name: 'Move to' })
			.click();
		await page
			.getByRole('menuitem', { name: 'Take out of its tab' })
			.click();
		await is(/>guide\.md\|routes\.ts$/u, 'out');

		const inside = await middle(file('guide.md'));

		await drag(await middle(page.locator('[data-tab-id]').last()), {
			x: inside.x,
			y: inside.y - 14,
		});
		await is(/>routes\.ts\|>guide\.md$/u, 'back in');
	});

	await check(
		'the column of the tabs takes the width it is given',
		async () => {
			const column = page.locator('[data-column="tabs"]');
			const edge = column.getByRole('separator');
			const width = async () => {
				await page.waitForTimeout(500);

				return Math.round((await column.boundingBox()).width);
			};
			const start = await width();
			const box = await edge.boundingBox();
			const y = 400;

			expect(
				Math.abs(box.x + box.width - start) < 3,
				`its edge is at ${box.x}, the column ends at ${start}`,
			);
			await drag({ x: box.x + 3, y }, { x: 400, y });

			const wide = await width();

			expect(Math.abs(wide - 400) < 5, `dragged to 400, it is ${wide}`);
			await shot('02-wide');
			await drag({ x: wide - 3, y }, { x: 70, y });
			expect(
				(await width()) === 56,
				`it is ${await width()}, not the icons`,
			);
			await shot('03-icons');

			// narrowed to its icons, a file is under its tab all the same
			const narrowed = await tied(page);

			expect(
				narrowed.file.x > narrowed.owner.x + 4,
				`narrowed, a file is not set in: ${JSON.stringify(narrowed)}`,
			);
			expect(
				narrowed.file.line,
				'narrowed, a file is not tied to its tab',
			);
			expect(
				narrowed.count,
				'narrowed, how many files it has is not told',
			);
			await drag({ x: 53, y }, { x: 300, y });
			expect(
				Math.abs((await width()) - 300) < 5,
				`back at ${await width()}`,
			);
			await edge.dblclick();
			expect((await width()) === 248, `its usual one: ${await width()}`);
			await edge.press('ArrowRight');
			expect((await width()) === 264, `with the keys: ${await width()}`);
		},
	);

	await check('so do the columns of a table', async () => {
		await openFile('team.csv');

		const title = page.getByRole('columnheader').first();
		const edge = title.getByRole('separator');
		const width = async () => Math.round((await title.boundingBox()).width);
		const start = await width();
		const from = await middle(edge);

		await drag(from, { x: from.x + 90, y: from.y });
		expect(
			Math.abs((await width()) - start - 90) < 3,
			`from ${start} to ${await width()}`,
		);

		const cell = await page.getByRole('gridcell').first().boundingBox();

		expect(
			Math.abs(cell.width - (await width())) < 2,
			'its cells did not follow',
		);
		expect(
			(await title.getAttribute('aria-sort')) === 'none',
			'the drag sorted the rows',
		);
		await shot('04-table');
		await edge.dblclick();
		expect((await width()) === start, `it fits again: ${await width()}`);
	});

	await check('the files stay when their tab closes', async () => {
		const head = page.locator('[data-tab-id]:has(> [aria-expanded])');

		await head.hover();
		await head.getByRole('button', { name: /^Close/u }).click();
		await page.waitForTimeout(400);
		expect(
			!(await bar()).includes('>') && (await bar()).includes('guide.md'),
			`left: ${await bar()}`,
		);
		await shot('05-loose');
	});

	// the rail of icons, in a window of its own
	const railPage = await context.newPage();

	railPage.setDefaultTimeout(6000);
	railPage.on('pageerror', (error) =>
		problems.push(`page: ${error.message}`),
	);
	await railPage.goto(url.replace('tabs=side', 'tabs=rail'), {
		waitUntil: 'networkidle',
	});
	await startTerminal(railPage);

	await check(
		'in the rail of icons a file is under its tab too',
		async () => {
			for (const name of ['guide.md', 'routes.ts']) {
				await railPage.keyboard.press('Control+P');
				await railPage.getByRole('combobox').fill(name);
				await railPage.getByRole('option', { name }).first().waitFor();
				await railPage.keyboard.press('Enter');
				await railPage.waitForTimeout(350);
			}

			// away from the rail: it is closed
			await railPage.mouse.move(700, 400);
			await railPage.waitForTimeout(500);

			const closed = await tied(railPage);

			if (shots)
				await railPage.screenshot({ path: join(shots, '06-rail.png') });
			expect(
				closed.file.x > closed.owner.x + 4,
				`a file is not set in: ${JSON.stringify(closed)}`,
			);
			expect(closed.file.line, 'a file is not tied to its tab');
			expect(closed.count, 'how many files it has is not told');

			// the count folds them away, all but the one on show
			await railPage
				.getByRole('button', { expanded: true, name: /^Files of / })
				.click();
			await railPage.mouse.move(700, 400);
			await railPage.waitForTimeout(500);
			expect(
				(await railPage.locator('[data-nested]').count()) === 1,
				'the files did not fold away',
			);
			if (shots)
				await railPage.screenshot({
					path: join(shots, '07-rail-folded.png'),
				});
		},
	);
	expect(problems.length === 0, problems.join('\n'));
} catch (error) {
	results.push({ error: String(error), name: 'the page', ok: false });
} finally {
	await browser.close();
}

console.log(JSON.stringify({ problems, results }, null, 2));
if (results.some(({ ok }) => !ok)) process.exit(1);
