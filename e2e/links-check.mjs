#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), where the links open
 * and the pane of the pages: what the setting and the keys choose, what a link offers
 * with the right button, the address, what a page asks for, its errors, and that it is
 * put away while something of the app is over it. The pages are imitated
 * (src/app/ipc/browser.demo.ts): the ones of the system are checked by
 * `browser-real-check.mjs`, in the built app.
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/links-check.mjs [--shots <dir>]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { goToSetting, leaveSettings } from './start.lib.mjs';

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
	const open = () => page.evaluate(() => globalThis.__vektoraOpened ?? []);
	const calls = (name) =>
		page.evaluate(
			(wanted) =>
				globalThis.__vektoraPages.calls.filter(
					([one]) => one === wanted,
				),
			name,
		);
	const pageTab = (name) => page.getByRole('tab', { name });
	const address = () => page.getByRole('textbox', { name: 'Address' });
	const line = async (text) => {
		await page.keyboard.type(text);
		await page.keyboard.press('Enter');
		await page.waitForTimeout(250);
	};
	/** Where a text is on the terminal. */
	const at = (text) =>
		page.evaluate((wanted) => {
			const [shown] = Object.values(globalThis.__vektoraTerminals());
			const row = shown
				.split('\n')
				.findLastIndex((one) => one.startsWith(wanted));
			const box = document
				.querySelector('.xterm-screen')
				.getBoundingClientRect();
			const [count] = globalThis.__vektoraRows();

			return {
				x: box.left + 12,
				y: box.top + (row + 0.5) * (box.height / count),
			};
		}, text);
	const choose = async (name) => {
		await page.keyboard.press('Control+Comma');
		await goToSetting(page, 'links');
		await page.getByRole('radio', { exact: true, name }).check();
		await page.waitForTimeout(150);
	};
	const until = async (what, find) => {
		for (let tries = 0; tries < 60; tries += 1) {
			if (await find()) return;
			await page.waitForTimeout(50);
		}
		throw new Error(`it never came: ${what}`);
	};

	page.setDefaultTimeout(6000);
	page.on('console', (message) => {
		if (message.type() === 'error')
			problems.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await page.goto(`${origin}/`, {
		timeout: 30_000,
		waitUntil: 'networkidle',
	});
	await page
		.getByRole('button', { name: /^New terminal/u })
		.first()
		.click();
	await page.getByRole('tab').first().waitFor();
	await page.waitForTimeout(600);

	await check('a link opens in the browser of the person', async () => {
		await line('links');

		const { x, y } = await at('https://example.com/written');

		await page.mouse.move(x, y, { steps: 3 });
		await page.waitForTimeout(250);
		await page.keyboard.down('Control');
		await page.mouse.click(x, y);
		await page.keyboard.up('Control');
		await until('the link', async () => (await open()).length === 1);
		same(await open(), ['https://example.com/written'], 'opened');
		same(await calls('open'), [], 'pages');
	});
	await check('with Shift too, it opens in a tab', async () => {
		const { x, y } = await at('https://example.com/written');

		await page.mouse.move(x + 3, y, { steps: 3 });
		await page.waitForTimeout(250);
		await page.keyboard.down('Control');
		await page.keyboard.down('Shift');
		await page.mouse.click(x + 3, y);
		await page.keyboard.up('Shift');
		await page.keyboard.up('Control');
		await pageTab(/Page of example\.com/u).waitFor();
		same((await open()).length, 1, 'opened outside');
		await until('its place', async () => {
			const last = (await calls('place')).at(-1);

			return last?.[2]?.width > 100;
		});
		await shot('1-page');
	});
	await check('its bar goes along', async () => {
		await address().fill('localhost:4000/a');
		await address().press('Enter');
		await pageTab(/Page of localhost:4000/u).waitFor();
		same(
			(await calls('go')).at(-1)[2],
			'http://localhost:4000/a',
			'address',
		);
		await page
			.locator('div:has(> [data-page-host])')
			.getByRole('button', { exact: true, name: 'Back' })
			.click();
		await until('back', async () =>
			(await calls('do')).some(([, , what]) => what === 'back'),
		);
		await address().fill('two words');
		await address().press('Enter');
		await page.getByText('That is not a web address.').waitFor();
		await address().press('Escape');
		same(
			await address().inputValue(),
			'http://localhost:4000/a',
			'the address',
		);
	});
	await check('it is put away under what the app opens', async () => {
		await page.getByRole('button', { name: 'More of this page' }).click();
		await page
			.getByRole('menuitem', { name: 'Find in the page' })
			.waitFor();
		await until('the picture', () =>
			page.locator('[data-page-host] img').count(),
		);
		await until(
			'it put away',
			async () => (await calls('place')).at(-1)[2] === null,
		);
		await shot('2-menu');
		await page.keyboard.press('Escape');
		await until(
			'it back',
			async () => (await calls('place')).at(-1)[2] !== null,
		);
		// a dialog, and a tab that is not on show
		await page.keyboard.press('Control+Shift+P');
		await until(
			'it put away',
			async () => (await calls('place')).at(-1)[2] === null,
		);
		await page.keyboard.press('Escape');
		await until(
			'it back',
			async () => (await calls('place')).at(-1)[2] !== null,
		);
		await page.getByRole('tab').first().click();
		await until(
			'it put away',
			async () => (await calls('place')).at(-1)[2] === null,
		);
		await pageTab(/Page of localhost/u).click();
		await until(
			'it back',
			async () => (await calls('place')).at(-1)[2] !== null,
		);
	});
	await check('what it asks for is asked to the person', async () => {
		await page.evaluate(() => {
			const { heard, pages } = globalThis.__vektoraPages;
			const [id] = pages.keys();

			heard.ask({
				ask: 7,
				file: '',
				id,
				kind: 'camera',
				origin: 'http://localhost:4000',
			});
			heard.ask({
				ask: 8,
				file: 'report.pdf',
				id,
				kind: 'download',
				origin: 'http://localhost:4000',
			});
		});
		await page.getByText('asks for your camera').waitFor();
		await shot('3-asks');
		await page
			.getByRole('button', { name: 'Do not allow' })
			.first()
			.click();
		await page.getByRole('button', { name: 'Download' }).click();
		same(
			(await calls('answer')).map(([, , ask, isAllowed]) => [
				ask,
				isAllowed,
			]),
			[
				[7, false],
				[8, true],
			],
			'answers',
		);
	});
	await check('a page that cannot be opened says why', async () => {
		await page.evaluate(() => {
			const { pages, tell } = globalThis.__vektoraPages;

			tell([...pages.keys()][0], { error: 'not_found' });
		});
		await page.getByText('That site was not found.').waitFor();
		await until(
			'it put away',
			async () => (await calls('place')).at(-1)[2] === null,
		);
		await shot('4-error');
		await page.getByRole('button', { name: 'Try again' }).click();
		await page.evaluate(() => {
			const { pages, tell } = globalThis.__vektoraPages;

			tell([...pages.keys()][0], { error: null });
		});
	});
	await check('the keys of the app are heard over it', async () => {
		await page.evaluate(() => {
			const { heard, pages } = globalThis.__vektoraPages;
			const [id] = pages.keys();

			// Ctrl+L goes to the address; Ctrl+Shift+P searches
			heard.key({
				id,
				more: { alt: false, code: 76, ctrl: true, shift: false },
			});
		});
		await until('the address', () =>
			address().evaluate((field) => field === document.activeElement),
		);
		await page.evaluate(() => {
			const { heard, pages } = globalThis.__vektoraPages;
			const [id] = pages.keys();

			heard.key({
				id,
				more: { alt: false, code: 80, ctrl: true, shift: true },
			});
		});
		await page.getByRole('combobox', { name: 'Search' }).waitFor();
		await page.keyboard.press('Escape');
	});
	await check(
		'what a page opens is a tab, and closed it lets its page go',
		async () => {
			await page.evaluate(() => {
				const { heard, pages } = globalThis.__vektoraPages;

				heard.open({
					id: [...pages.keys()][0],
					more: 'https://other.example.com/',
				});
			});
			await pageTab(/Page of other/u).waitFor();
			await pageTab(/Page of other/u).click({ button: 'middle' });
			await page.waitForTimeout(2300);
			same((await calls('close')).length, 1, 'closed');
		},
	);
	await check('the setting chooses, and a link offers both', async () => {
		await choose('Localhost in Vektora');
		await shot('5-setting');
		await leaveSettings(page);
		await page.keyboard.press('Control+P');
		await page.getByRole('combobox', { name: 'Search' }).fill('README.md');
		await page.getByRole('option', { name: 'README.md' }).first().click();

		const link = page.getByRole('link', { name: 'the docs' });

		await link.click();
		await until('the link', async () => (await open()).length === 2);
		await link.click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Copy the link' }).waitFor();
		await shot('6-link-menu');
		await page.getByRole('menuitem', { name: 'Open in Vektora' }).click();
		await pageTab(/Page of example\.com/u).waitFor();
	});
	await check(
		'it is offered with the +, and starts with no address',
		async () => {
			await page
				.getByRole('button', { name: /^New tab/u })
				.first()
				.click({ button: 'right' });
			await page
				.getByRole('menuitem', { exact: true, name: 'New' })
				.hover();
			await page.getByRole('menuitem', { name: 'Web page' }).click();
			await page.getByText('Where to?').waitFor();
			await until('the address', () =>
				address().evaluate((field) => field === document.activeElement),
			);
			await shot('7-new');
		},
	);
} finally {
	await browser.close();
}

console.log(JSON.stringify(results, null, 2));
process.exit(results.every(({ ok }) => ok) ? 0 : 1);
