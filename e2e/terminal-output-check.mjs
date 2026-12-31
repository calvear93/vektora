#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what can be done with
 * what a terminal shows: the files it names, the corner of each command that ended, its
 * menu, and the settings that turn them off. The shell is the one of the preview.
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/terminal-output-check.mjs [--shots <dir>]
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
	const corner = page.locator('[data-output-corner]');
	const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
	const written = () =>
		page.evaluate(() => Object.values(globalThis.__vektoraTerminals())[0]);
	const line = async (text) => {
		await page.keyboard.type(text);
		await page.keyboard.press('Enter');
		await page.waitForTimeout(250);
	};
	/** Puts the pointer on the last row a text is in, some letters after its start. */
	const hover = async (text, letters = 2) => {
		const at = await page.evaluate(
			({ letters: after, wanted }) => {
				const lines = Object.values(
					globalThis.__vektoraTerminals(),
				)[0].split('\n');
				const row = lines.findLastIndex((one) => one.includes(wanted));
				const box = document
					.querySelector('.xterm-screen')
					.getBoundingClientRect();
				const [count] = globalThis.__vektoraRows();

				return {
					x: box.left + (lines[row].indexOf(wanted) + after) * 8,
					y: box.top + (row + 0.5) * (box.height / count),
				};
			},
			{ letters, wanted: text },
		);

		await page.mouse.move(at.x + 4, at.y);
		await page.mouse.move(at.x, at.y);
		await page.waitForTimeout(350);

		return at;
	};
	const terminalTab = page.getByRole('tab').first();
	const button = (name) => corner.getByRole('button', { name });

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
	await terminalTab.waitFor();
	await page.waitForTimeout(600);
	await line('files');
	await line('table');
	await line('fail');

	await check(
		'a command that ended has its corner, with how it went',
		async () => {
			await hover('2 | Eva');
			await corner.waitFor();
			await shot('1-table');
			await hover('> fail');
			expect(
				(await corner.textContent()).includes('3 ·'),
				`the code is not told: ${await corner.textContent()}`,
			);
			await shot('2-failed');
		},
	);
	await check(
		'what it wrote is copied, without the line that ran it',
		async () => {
			await hover('2 | Eva');
			await button('Copy the output').click();
			same(
				(await clipboard()).replaceAll('\r', ''),
				' id | name\n----+------\n  1 | Ana\n  2 | Eva\n(2 rows)',
				'copied',
			);
		},
	);
	await check('it runs again, and not over what is written', async () => {
		await hover('2 | Eva');
		await button('Run the command again').click();
		await page.waitForTimeout(300);
		same((await written()).match(/2 \| Eva/gu).length, 2, 'times it ran');
		await page.keyboard.type('half');
		await hover('2 | Eva');
		await button('Run the command again').click();
		await page
			.getByText('The terminal is busy, or has something written')
			.first()
			.waitFor();
		same((await written()).match(/2 \| Eva/gu).length, 2, 'times it ran');
		await page.keyboard.press('Control+C');
	});
	await check('a table opens as one', async () => {
		await hover('2 | Eva');
		await button('Open as a table').click();
		await page.getByRole('columnheader', { name: /name/u }).waitFor();
		await page.getByText('Eva', { exact: true }).first().waitFor();
		await shot('3-grid');
		await terminalTab.click();
	});
	await check('a file that is there opens at its line', async () => {
		const gone = await hover('src/gone.ts');

		same(
			await page.locator('[data-pane] [title*="gone.ts"]').count(),
			0,
			'links to what is not there',
		);
		expect(gone.y > 0, 'it is not in sight');

		const { x, y } = await hover('docs/guide.md:3');

		await page.locator('[title*="to open it at line 3"]').waitFor();
		await shot('4-path');
		await page.mouse.click(x, y);
		same(
			await page.getByRole('tab', { name: /guide\.md/u }).count(),
			0,
			'tabs',
		);
		await page.keyboard.down('Control');
		await page.mouse.click(x, y);
		await page.keyboard.up('Control');
		await page.getByRole('tab', { name: /guide\.md/u }).waitFor();
		await terminalTab.click();
	});
	await check('the menu has the file and the command', async () => {
		const { x, y } = await hover('docs/guide.md:3');

		await page.mouse.click(x, y, { button: 'right' });
		for (const name of [
			'Open the file',
			'Open beside',
			'Copy the output',
			'Copy the command',
			'Run the command again',
		])
			await page.getByRole('menuitem', { name }).waitFor();
		await shot('5-menu');
		await page.getByRole('menuitem', { name: 'Copy the path' }).click();
		same(await clipboard(), '~/projects/api/docs/guide.md', 'path');
	});
	await check('erased, there is nothing to do with it', async () => {
		await page.mouse.move(5, 5);
		await terminalTab.click();
		await page.locator('.xterm-screen').first().click();
		await line('redraw 3');
		await page.waitForTimeout(1600);
		await hover('row 2');
		same(await corner.count(), 0, 'corners');
	});
	await check(
		'a click alone opens a file, when the settings say so',
		async () => {
			const viewers = page.locator('[data-code-viewer]:visible');
			const press = async () => {
				await terminalTab.click();
				await page.locator('.xterm-screen').first().click();
				await line('files');

				const { x, y } = await hover('docs/guide.md:3');

				await page.mouse.click(x, y);
				await page.waitForTimeout(400);
			};

			await press();
			same(
				await terminalTab.getAttribute('aria-selected'),
				'true',
				'with Ctrl only',
			);
			await page.keyboard.press('Control+Comma');
			await goToSetting(page, 'terminal/output');
			await page
				.getByRole('switch', { name: /^Open with a single/u })
				.click();
			await page.getByRole('button', { name: /^Apply/u }).click();
			await page.waitForTimeout(700);
			await leaveSettings(page);
			await press();
			await viewers.first().waitFor();
			same(
				await terminalTab.getAttribute('aria-selected'),
				'false',
				'with a click',
			);
		},
	);
	await check('the settings turn both off', async () => {
		await page.keyboard.press('Control+Comma');
		await goToSetting(page, 'terminal/output');
		await page
			.locator('[data-parts]')
			.getByText('Output', { exact: true })
			.waitFor();
		for (const name of ['Open the files', 'Actions on each command']) {
			const toggle = page.getByRole('switch', {
				name: new RegExp(name, 'u'),
			});

			await toggle.scrollIntoViewIfNeeded();
			await toggle.click();
		}
		await shot('6-settings');
		await page.getByRole('button', { name: /^Apply/u }).click();
		await page.waitForTimeout(700);
		await leaveSettings(page);
		await terminalTab.click();
		await page.locator('.xterm-screen').first().click();
		await line('files');
		await hover('docs/guide.md:3');
		same(await corner.count(), 0, 'corners');
		same(await page.locator('[title*="to open it"]').count(), 0, 'links');
	});
} finally {
	await browser.close();
}

for (const { error, name, ok } of results)
	console.log(
		`${ok ? 'ok  ' : 'FAIL'} ${name}${error ? `\n     ${error}` : ''}`,
	);
if (results.some(({ ok }) => !ok)) process.exitCode = 1;
