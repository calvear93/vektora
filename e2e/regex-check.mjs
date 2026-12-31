#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the panel that tries
 * regular expressions: what it finds as it is typed, what is wrong and where, one that
 * never ends, the replacement, the pieces, the cases, what it says in words, what it
 * copies, and that it is opened from a code. The core is imitated
 * (src/app/ipc/ipc.browser.ts); ICU itself is checked by the tests of `regex_icu.rs`.
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/regex-check.mjs [--shots <dir>]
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
	const expression = () => page.getByRole('textbox', { name: 'Expression' });
	const text = () => page.getByRole('textbox', { name: 'Text to try' });
	const write = async (field, value) => {
		await field().click();
		await page.keyboard.press('Control+A');
		if (value) await page.keyboard.insertText(value);
		else await page.keyboard.press('Delete');
	};
	const view = (name) => page.getByRole('tab', { name }).click();
	const choose = async (...names) => {
		for (const name of names)
			await page.getByRole('menuitem', { name }).last().click();
	};
	/** What is drawn in the text as found. */
	const found = () =>
		text().evaluate((element) =>
			[...element.querySelectorAll('[class*="match"]')].map(
				(mark) => mark.textContent,
			),
		);

	page.setDefaultTimeout(6000);
	page.on('console', (message) => {
		if (message.type() === 'error')
			problems.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await page.goto(origin, {
		timeout: 30_000,
		waitUntil: 'networkidle',
	});
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await page.getByRole('tab').first().waitFor();
	await page.waitForTimeout(600);
	await page
		.getByRole('button', { name: /^New tab/u })
		.first()
		.click({ button: 'right' });
	await choose('New', 'Regular expression');
	await expression().waitFor();
	await shot('01-empty');

	await check('what it finds is drawn as it is typed', async () => {
		await expression().focus();
		await page.keyboard.type(String.raw`(\w)(\d+)`);
		await write(text, 'a12 b7 c');
		await page.getByText('2 matches').waitFor();
		same(await found(), ['a12', 'b7'], 'what is drawn');
		await page.getByText('Group 2').first().waitFor();
		await shot('02-matches');
	});

	await check('an option changes what it finds', async () => {
		await page.getByRole('button', { name: /All the matches/u }).click();
		await page.getByText('1 match', { exact: true }).waitFor();
		await page.getByText('Only the first match is looked for.').waitFor();
		await page.getByRole('button', { name: /All the matches/u }).click();
		await page.getByText('2 matches').waitFor();
	});

	await check('it is replaced and split', async () => {
		await view('Replace');
		await page.getByRole('textbox', { name: 'Replace with' }).fill('<$2');
		await page.getByRole('button', { exact: true, name: '$1' }).click();
		await page.getByText('<12a <7b c').waitFor();
		await shot('03-replace');
		await view('Split');
		await page.getByText('7 pieces').waitFor();
	});

	await check('what it means is said, and lit where it is', async () => {
		await view('Explanation');
		await page.getByText('a digit, one or more times').hover();
		same(
			await expression().evaluate((element) =>
				[...element.querySelectorAll('[class*="looked"]')]
					.map((mark) => mark.textContent)
					.join(''),
			),
			String.raw`\d+`,
			'what is lit',
		);
		await shot('04-explain');
	});

	await check('what is wrong says where', async () => {
		await write(expression, 'ab(c');
		await page.getByText('This parenthesis is never closed').waitFor();
		same(
			await expression()
				.locator('[class*="wrong"]')
				.first()
				.textContent(),
			'(',
			'what is underlined',
		);
		await shot('05-wrong');
	});

	await check(
		'one that never ends is stopped, and the window goes on',
		async () => {
			await write(expression, '^(a+)+$');
			await page.getByText('This can take forever').waitFor();
			await write(text, `${'a'.repeat(40)}!`);

			// the window answers while it runs
			const lag = await page.evaluate(async () => {
				let worst = 0;
				let last = performance.now();

				while (performance.now() - last < 1 || worst < 1) {
					const start = performance.now();

					await new Promise(requestAnimationFrame);
					worst = Math.max(worst, performance.now() - start);
					if (performance.now() - last > 500) break;
					last = Math.min(last, start);
				}

				return worst;
			});

			expect(lag < 200, `the window stopped for ${Math.round(lag)} ms`);
			await page.getByRole('tab', { name: 'Matches' }).click();
			await page.getByText('It took more than a second').waitFor();
			await shot('06-late');
			await write(expression, 'a{3}');
			await page.getByText('13 matches').waitFor();
		},
	);

	await check('the cases say whether each is as expected', async () => {
		await write(expression, String.raw`^\d+$`);
		await view('Cases');
		await page.getByRole('button', { name: 'Add a text' }).click();
		await page
			.getByRole('textbox', { exact: true, name: 'Text' })
			.fill('12');
		await page.getByRole('button', { name: 'Add a text' }).click();
		await page
			.getByRole('textbox', { exact: true, name: 'Text' })
			.last()
			.fill('x');
		await page.getByText('1 of 2 as expected').waitFor();
		await page
			.getByRole('radio', { name: 'Must not match' })
			.last()
			.check();
		await page.getByText('2 of 2 as expected').waitFor();
		await shot('07-cases');
	});

	await check(
		'an example is loaded, and one of the person is kept',
		async () => {
			const library = page.getByRole('button', { name: 'Library' });

			await library.click();
			await shot('08-library');
			await choose('HL7 v2 segment and its fields');
			await view('Matches');
			await page.getByText('3 matches').waitFor();
			await shot('09-hl7');
			await library.click();
			await choose('Save this expression…');
			await page.getByRole('textbox', { name: 'Name' }).fill('segments');
			await page.keyboard.press('Enter');
			await write(expression, 'x');
			await library.click();
			await choose('Mine', 'segments');
			await page.getByText('3 matches').waitFor();
		},
	);

	await check('it is copied as ObjectScript, with ICU', async () => {
		await page.getByRole('radio', { name: 'ICU · ObjectScript' }).check();
		await page.getByText(/It runs with the ICU 72.1/u).waitFor();
		await write(expression, String.raw`"(\d)"`);
		await page.getByRole('button', { name: 'Copy as' }).click();
		await choose(/\$MATCH/u);
		same(
			await page.evaluate(() => navigator.clipboard.readText()),
			String.raw`$MATCH(text, "(?m)""(\d)""")`,
			'what was copied',
		);
		await shot('10-icu');
	});

	await check('it is opened from what is chosen in a code', async () => {
		await page.keyboard.press('Control+Shift+E');
		await page
			.getByRole('treeitem', { exact: true, name: 'package.json' })
			.dblclick();

		const code = page.locator('.cm-content').filter({ hasText: 'private' });

		await code.waitFor();
		if (await page.getByRole('radio', { name: 'Source' }).count())
			await page.getByRole('radio', { name: 'Source' }).check();
		await code.getByText('"private"').first().dblclick();
		await code.getByText('"private"').first().click({ button: 'right' });
		await choose('Try this expression');
		await expression().last().waitFor();
		await page.getByText('private').first().waitFor();
	});

	expect(problems.length === 0, problems.join('\n'));
} finally {
	await browser.close();
}

for (const { error, name, ok } of results)
	console.log(`${ok ? '✓' : '✗'} ${name}${error ? `\n    ${error}` : ''}`);

process.exit(results.every(({ ok }) => ok) ? 0 : 1);
