// @ts-check
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the icons of the
 * tree of files and the setting that turns them off, the ways to close a file, and a
 * CSV shown as a table. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/file-look-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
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

const url = process.env.VEKTORA_URL ?? 'http://localhost:1420';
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
			error: String(error).split('\n').slice(0, 3).join(' '),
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
		viewport: { height: 780, width: 1280 },
	});
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const item = (name) =>
		page.getByRole('tree').getByRole('treeitem', { exact: true, name });
	const look = (name) =>
		item(name).locator('[data-file-icon]').getAttribute('data-file-icon');
	const table = () => page.getByRole('grid');
	const names = () =>
		table()
			.getByRole('row')
			.evaluateAll((rows) =>
				rows
					.slice(1)
					.map(
						(row) =>
							row.querySelector('[role=gridcell]')?.textContent,
					),
			);
	const isClosed = (name) =>
		page
			.getByRole('button', { exact: true, name: `Close ${name}` })
			.first()
			.waitFor({ state: 'detached' });

	page.setDefaultTimeout(8000);
	page.on('console', (message) => {
		if (message.type() === 'error')
			problems.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await page.goto(url, { waitUntil: 'networkidle' });
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await page.getByRole('tab').first().waitFor();
	await page.keyboard.press('Control+Shift+E');
	await page.getByRole('tree').waitFor();

	await check('files and folders are drawn by what they hold', async () => {
		expect(
			(await look('docs')) === 'folder-documents',
			'the folder of the documents',
		);
		await item('docs').click();
		await item('team.csv').waitFor();
		expect((await look('src')) === 'folder-orange-code', 'the source');
		expect((await look('team.csv')) === 'csv', 'a CSV is a table');
		expect((await look('package.json')) === 'node', 'a package');

		// a file lines up with the folder beside it, arrow aside
		const [folder, file] = await Promise.all(
			['docs', 'package.json'].map((name) =>
				item(name).locator('[data-file-icon]').boundingBox(),
			),
		);

		expect(
			Math.abs(folder.x - file.x) < 1,
			`the icons do not line up: ${folder.x} and ${file.x}`,
		);
		await shot('01-tree');
	});

	await check('a CSV is a table that sorts and searches', async () => {
		await item('team.csv').dblclick();
		await table().waitFor();
		expect(
			(await names()).join() === 'Ángela,Bruno,Carla',
			`the rows are ${await names()}`,
		);
		await table().getByRole('button', { name: 'commits' }).click();
		expect(
			(await names()).join() === 'Bruno,Ángela,Carla',
			`sorted by commits: ${await names()}`,
		);
		await shot('02-csv');
		await page
			.getByRole('searchbox', { name: 'Search the rows' })
			.fill('vina');
		await page.getByText('1 of 3 rows').waitFor();
		expect((await names()).join() === 'Ángela', `found ${await names()}`);
		await page.getByRole('searchbox', { name: 'Search the rows' }).fill('');
	});

	await check('a long CSV scrolls to its end, drawn in part', async () => {
		await page.getByRole('radio', { name: 'Split' }).check();
		await page.getByRole('button', { exact: true, name: 'Edit' }).click();
		await page.locator('.cm-content').click();
		await page.keyboard.press('Control+A');
		// set as a paste is: twenty thousand rows are not typed
		await page.evaluate(() => {
			const data = new DataTransfer();
			const rows = Array.from(
				{ length: 20_000 },
				(_, index) => `row ${index + 1};${index}`,
			);

			data.setData('text/plain', ['name;value', ...rows].join('\n'));
			document.querySelector('.cm-content').dispatchEvent(
				new ClipboardEvent('paste', {
					bubbles: true,
					cancelable: true,
					clipboardData: data,
				}),
			);
		});
		await page.getByText('20,000 rows').waitFor();
		await shot('03-split');
		await page.getByRole('radio', { name: 'Preview' }).check();
		await table().evaluate((element) => {
			element.parentElement.scrollTop =
				element.parentElement.scrollHeight;
		});
		await table().getByText('row 20000', { exact: true }).waitFor();

		const place = await table().evaluate((element) => {
			const rows = element.querySelectorAll('[role=row]');
			const frame = element.parentElement.getBoundingClientRect();

			return {
				bottom:
					frame.bottom -
					rows[rows.length - 1].getBoundingClientRect().bottom,
				count: rows.length,
				head: rows[0].getBoundingClientRect().top - frame.top,
			};
		});

		expect(place.count < 100, `${place.count} rows are drawn`);
		expect(
			Math.abs(place.head) < 1.5,
			`the titles are off by ${place.head}`,
		);
		expect(
			place.bottom > -1.5 && place.bottom < 24,
			`the last row ends ${place.bottom} from the edge`,
		);
		await shot('03-long-csv');
	});

	await check('closing a changed file from its bar asks first', async () => {
		await page
			.getByRole('button', { exact: true, name: 'Close pane' })
			.click();
		await page
			.getByRole('button', { name: 'Close without saving' })
			.click();
		await table().waitFor({ state: 'detached' });
		await isClosed('team.csv');
	});

	await check(
		'the tree closes a file, by its button and its menu',
		async () => {
			await item('README.md').dblclick();

			const close = item('README.md').getByRole('button', {
				name: 'Close README.md',
			});

			await close.click();
			await close.waitFor({ state: 'detached' });
			await item('package.json').dblclick();
			await item('package.json').getByRole('button').waitFor();
			await item('package.json').click({ button: 'right' });
			await page
				.getByRole('menuitem', { exact: true, name: 'Close' })
				.click();
			await item('package.json')
				.getByRole('button')
				.waitFor({ state: 'detached' });
			expect(
				(await page.getByRole('tab').count()) === 1,
				'only the terminal is left',
			);
		},
	);

	await check('the setting goes back to plain icons', async () => {
		await page.keyboard.press('Control+,');
		await goToSetting(page, 'files');
		await page
			.getByRole('combobox', { exact: true, name: 'Icon pack' })
			.selectOption('line');
		await shot('04-setting');
		await leaveSettings(page);
		await page
			.getByRole('tree')
			.locator('[data-file-icon]')
			.first()
			.waitFor({ state: 'detached' });
		await shot('05-plain');
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(JSON.stringify({ problems, results }, null, 2));
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
