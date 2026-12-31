#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the spelling: what is
 * wrong is underlined in a file and in the message of a commit, letter by letter; another
 * word is chosen with the mouse and the keyboard, and undone; a word is added and taken
 * out; and each place is turned off by its switch. The core is imitated and knows a few
 * words (src/app/ipc/spelling.demo.ts): the dictionaries are checked by `spelling.rs`.
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/spelling-check.mjs [--shots <dir>]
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
	const code = () => page.locator('.cm-content').first();
	const marks = () => page.locator('.cm-misspelled');
	const waitMarks = async (wanted) => {
		await page
			.waitForFunction(
				(all) =>
					JSON.stringify(
						[...document.querySelectorAll('.cm-misspelled')].map(
							(mark) => mark.textContent,
						),
					) === JSON.stringify(all),
				wanted,
			)
			.catch(async () =>
				same(await marks().allTextContents(), wanted, 'marked'),
			);
	};
	const message = () => page.getByRole('textbox', { name: 'Message' });
	const lines = () =>
		page.locator('[class*="lines"][aria-hidden] mark[data-from]');

	page.setDefaultTimeout(6000);
	page.on('console', (one) => {
		if (one.type() === 'error') problems.push(`console: ${one.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await page.goto(origin, {
		timeout: 30_000,
		waitUntil: 'networkidle',
	});
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await page.waitForTimeout(600);
	await page
		.getByRole('button', { name: /^New tab/u })
		.first()
		.click({ button: 'right' });
	await page.getByRole('menuitem', { name: 'New' }).last().click();
	await page
		.getByRole('menuitem', { name: /document/iu })
		.last()
		.click();
	await code().waitFor();

	await check('what is wrong is underlined once it rests', async () => {
		await code().click();
		await page.keyboard.type(
			'# El camion\n\nLa atencion del paziente, `recieve` y https://a.cl/camion ',
		);
		await waitMarks(['camion', 'atencion', 'paziente']);
		await shot('01-marks');
	});

	await check('a right click offers others, and one is written', async () => {
		await marks().nth(1).click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'atención' }).waitFor();
		await shot('02-menu');
		await page.getByRole('menuitem', { name: 'atención' }).click();
		await waitMarks(['camion', 'paziente']);
		await page.keyboard.press('Control+z');
		await waitMarks(['camion', 'atencion', 'paziente']);
	});

	await check('Ctrl+. offers them with the keyboard', async () => {
		await page.keyboard.press('Control+Home');
		await page.keyboard.press('Control+.');
		await page.getByRole('menuitem', { name: 'camión' }).waitFor();
		await page.keyboard.press('Enter');
		await waitMarks(['atencion', 'paziente']);
	});

	await check('a word is added, and that is undone', async () => {
		await marks().last().click({ button: 'right' });
		await page
			.getByRole('menuitem', { name: 'Add “paziente” to my dictionary' })
			.click();
		await waitMarks(['atencion']);
		await page.getByRole('button', { name: 'Undo' }).click();
		await waitMarks(['atencion', 'paziente']);
	});

	await check('one is passed over in this file', async () => {
		await marks().last().click({ button: 'right' });
		await page
			.getByRole('menuitem', { name: 'Ignore in this file' })
			.click();
		await waitMarks(['atencion']);
	});

	await check(
		'the message of a commit has its own, letter by letter',
		async () => {
			await page.keyboard.press('Control+Shift+G');
			await message().click();
			await page.keyboard.type('El camion no llega al ospital y sigue ');
			await lines().nth(1).waitFor();

			same(
				await lines().allTextContents(),
				['camion', 'ospital'],
				'marked',
			);

			// the line is where the word is: a canvas measures the text before it
			const [drawn, wanted] = await page.evaluate(() => {
				const mark = document.querySelector('mark[data-from="3"]');
				const field = mark.closest('div[aria-hidden]').parentElement;
				const area = field.querySelector('textarea');
				const own = getComputedStyle(area);
				const pen = document.createElement('canvas').getContext('2d');

				pen.font = own.font;

				return [
					mark.getBoundingClientRect().left,
					area.getBoundingClientRect().left +
						Number.parseFloat(own.borderLeftWidth) +
						Number.parseFloat(own.paddingLeft) +
						pen.measureText('El ').width,
				];
			});

			expect(
				Math.abs(drawn - wanted) < 1.5,
				`the line starts at ${drawn}, and the word at ${wanted}`,
			);
			await shot('03-commit');

			const box = await lines().first().boundingBox();

			await page.mouse.click(box.x + 8, box.y + 6, { button: 'right' });
			await page.getByRole('menuitem', { name: 'camión' }).click();
			same(
				await message().inputValue(),
				'El camión no llega al ospital y sigue ',
				'the message',
			);
			await page.keyboard.press('Control+z');
			same(
				await message().inputValue(),
				'El camion no llega al ospital y sigue ',
				'undone',
			);
			await message().press('Control+End');
			await page.keyboard.press('Control+.');
			await page.getByRole('menuitem', { name: 'camión' }).waitFor();
			await page.keyboard.press('Escape');
		},
	);

	await check(
		'each place has its switch, and the words are listed',
		async () => {
			await page
				.getByRole('button', { exact: true, name: 'Settings' })
				.click();
			await goToSetting(page, 'spelling');
			await page
				.getByRole('switch', { name: 'Commit message' })
				.waitFor();
			await shot('04-settings');
			await page.getByRole('textbox', { name: 'Words' }).fill('zurdito');
			await page.keyboard.press('Enter');
			await page.getByText('zurdito', { exact: true }).waitFor();
			await page
				.getByRole('switch', { name: 'Markdown and text' })
				.click();
			await leaveSettings(page);
			await waitMarks([]);
			same(await lines().count(), 2, 'the ones of the commit');
			await page.setViewportSize({ height: 860, width: 1720 });
		},
	);

	expect(problems.length === 0, problems.join('\n'));
} finally {
	await browser.close();
}

for (const { error, name, ok } of results)
	console.log(`${ok ? '✓' : '✗'} ${name}${error ? `\n    ${error}` : ''}`);

process.exit(results.every(({ ok }) => ok) ? 0 : 1);
