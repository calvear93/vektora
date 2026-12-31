// @ts-check
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the colours of
 * ObjectScript, in a class and in a routine, and how a document is formatted: by its
 * shortcut, by the search and by its button, also with the brackets in colours and the
 * guides of the indentation on. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/format-check.mjs [--shots <dir>]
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
		viewport: { height: 860, width: 1280 },
	});
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const editor = () => page.locator('.cm-content:visible');
	const lines = () => page.locator('.cm-content:visible .cm-line');
	const text = async () => (await lines().allInnerTexts()).join('\n');
	const toast = (words) => page.getByText(words).first();
	const open = async (name) => {
		await page.keyboard.press('Control+P');
		await page.getByRole('combobox').fill(name);
		await page.getByRole('option', { name }).first().waitFor();
		await page.keyboard.press('Enter');
		await page.getByRole('tab', { name }).first().waitFor();
		await editor().waitFor();
	};
	const until = async (holds, message) => {
		for (let count = 0; count < 40; count += 1) {
			// eslint-disable-next-line no-await-in-loop -- one look after another
			if (await holds()) return;
			// eslint-disable-next-line no-await-in-loop -- as above
			await page.waitForTimeout(100);
		}

		throw new Error(message);
	};
	/** The colour a word of the code has, against the one of the plain text. */
	const colourOf = (word) =>
		editor().evaluate((content, wanted) => {
			const span = [...content.querySelectorAll('.cm-line span')].find(
				(one) => one.textContent === wanted,
			);

			return span ? getComputedStyle(span).color : null;
		}, word);

	page.setDefaultTimeout(6000);
	page.on('console', (message) => {
		if (message.type() === 'error')
			problems.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await page.goto(url, { waitUntil: 'networkidle' });
	await page
		.getByRole('button', { name: /^New terminal/u })
		.first()
		.click();
	await page.getByRole('tab').first().waitFor();

	await check('in a terminal there is nothing to format', async () => {
		await page.keyboard.press('Control+Shift+P');
		await page.getByRole('combobox').fill('format the document');
		await page.waitForTimeout(300);
		expect(
			(await page
				.getByRole('option', { name: /Format the document/u })
				.count()) === 0,
			'the command is offered',
		);
		await page.keyboard.press('Escape');
	});

	await check('a class of ObjectScript has its colours', async () => {
		await open('Visit.cls');
		await until(
			async () => (await colourOf('Class')) !== null,
			'it is not coloured',
		);

		const words = ['Class', 'Clinic.Visit', '^ClinicVisit', '$$$OK'];
		const found = [];

		for (const word of words)
			// eslint-disable-next-line no-await-in-loop -- one after another
			found.push(await colourOf(word));

		const plain = await editor().evaluate(
			(content) => getComputedStyle(content).color,
		);

		for (const [index, colour] of found.entries())
			expect(
				colour && (colour !== plain || words[index] === 'Clinic.Visit'),
				`${words[index]} is ${colour}`,
			);
		// SQL and Python inside the class are read as what they are
		expect((await colourOf('SELECT')) === found[0], 'SELECT is not SQL');
		expect((await colourOf('import')) === found[0], 'import is not Python');
		await shot('01-objectscript');
	});

	await check('the shortcut formats it, and leaves it unsaved', async () => {
		const before = await text();

		await editor().click();
		await page.keyboard.press('Shift+Alt+F');
		await until(async () => (await text()) !== before, 'nothing changed');

		const now = await text();

		expect(
			now.includes('\n\t\ts ^ClinicVisit(..Code) = pReason   ; what'),
			'the global is not one step in',
		);
		expect(
			now.includes('\n\t\tif ..Code = "" {\n\t\t\tset tSC'),
			'the block is not two steps in',
		);
		expect(now.includes('\n    import iris\n'), 'Python was moved');
		await page.getByText('Not saved').first().waitFor();
		await shot('02-formatted');
		await editor().click();
		await page.keyboard.press('Control+Z');
		await until(
			async () => (await text()) === before,
			'it does not come back at once',
		);
	});

	await check('a routine has a colour for each of its parts', async () => {
		// what a theme that says every part of code gives
		const parts = [
			'keyword',
			'function',
			'definition',
			'variable',
			'constant',
			'property',
			'type',
			'name',
			'regexp',
			'meta',
		];
		const said = await page.addStyleTag({
			content: `:root { ${parts
				.map(
					(part, at) =>
						`--app-syntax-${part}: rgb(${at * 20 + 5}, 100, ${250 - at * 20})`,
				)
				.join('; ')} }`,
		});
		const painted = (at) => `rgb(${at * 20 + 5}, 100, ${250 - at * 20})`;
		const words = {
			'##class': 'keyword',
			'#include': 'meta',
			$$$LIMIT: 'function',
			$horolog: 'variable',
			$order: 'function',
			'..#MAXROWS': 'constant',
			'.Age': 'property',
			':count': 'name',
			'?1.3N': 'regexp',
			'^Triage': 'variable',
			'Clinic.Patient': 'type',
			first: 'definition',
			// a label that is called, and SQL inside the routine
			'log^ClinicLog': 'function',
			SELECT: 'keyword',
		};

		await open('Triage.mac');
		await until(
			async () => (await colourOf('first')) !== null,
			'it is not coloured',
		);

		const wrong = [];

		for (const [word, part] of Object.entries(words)) {
			// eslint-disable-next-line no-await-in-loop -- one after another
			const colour = await colourOf(word);

			if (colour !== painted(parts.indexOf(part)))
				wrong.push(`${word} is ${colour}, not ${part}`);
		}

		await shot('01b-routine');
		await said.evaluate((style) => style.remove());
		expect(wrong.length === 0, wrong.join('; '));
	});

	await check(
		'formatted with its brackets in colours and its guides, they follow',
		async () => {
			const settings = page.getByRole('dialog', { name: 'Settings' });
			const aids = async (isOn) => {
				await page
					.getByRole('button', { exact: true, name: 'Settings' })
					.click();
				await goToSetting(settings, 'editor/view');
				for (const name of [
					'Brackets in colours',
					'Indentation guides',
				])
					// eslint-disable-next-line no-await-in-loop -- one after another
					await settings
						.getByRole('switch', { name })
						.setChecked(isOn);
				await leaveSettings(page);
			};
			/** The levels of the guides of the line that says a text. */
			const levelsOf = (words) =>
				editor().evaluate((content, wanted) => {
					const line = [...content.querySelectorAll('.cm-line')].find(
						(one) => one.textContent.includes(wanted),
					);

					return Number(
						line?.style.getPropertyValue('--indent-levels') || 0,
					);
				}, words);
			const brackets = () =>
				editor().locator('[class*="cm-rainbow-"]').count();

			await open('Visit.cls');
			expect((await brackets()) === 0, 'brackets nobody asked for');
			await aids(true);
			await until(
				async () => (await brackets()) > 10,
				'the brackets are not coloured',
			);
			expect(
				(await levelsOf('s ^ClinicVisit')) === 1,
				`the line of the global has ${await levelsOf('s ^ClinicVisit')} guides`,
			);

			const before = await text();
			const coloured = await brackets();

			await editor().click();
			await page.keyboard.press('Shift+Alt+F');
			await until(
				async () => (await text()) !== before,
				'nothing changed',
			);
			await until(
				async () => (await levelsOf('s ^ClinicVisit')) === 2,
				'the guides did not follow the line that moved',
			);
			expect(
				(await levelsOf('$$$GeneralError')) === 3,
				'the deepest line has not three guides',
			);
			expect(
				(await brackets()) === coloured,
				`${await brackets()} brackets are coloured, of ${coloured}`,
			);
			await shot('02b-formatted-with-aids');
			await editor().click();
			await page.keyboard.press('Control+Z');
			await until(
				async () => (await text()) === before,
				'it does not come back at once',
			);
			await aids(false);
			await until(
				async () => (await brackets()) === 0,
				'the brackets stay in colours',
			);
		},
	);

	await check('the search formats JSON', async () => {
		await open('limits.json');
		await page.keyboard.press('Control+Shift+P');
		await page.getByRole('combobox').fill('format the document');
		await page
			.getByRole('option', { name: /Format the document/u })
			.waitFor();
		await page.keyboard.press('Enter');
		await until(
			async () =>
				/^\{\n\s+"visits": 500,\n\s+"rooms": \["a", "b"\]\n\}/u.test(
					await text(),
				),
			`it is ${await text()}`,
		);
		// saved with nothing of the document in use
		await page.evaluate(() => document.activeElement?.blur());
		await page.getByText('Not saved').waitFor();
		await page.keyboard.press('Control+S');
		await page.getByText('Not saved').waitFor({ state: 'hidden' });
	});

	await check(
		'the button formats TypeScript, and says when it was',
		async () => {
			await open('routes.ts');

			const button = page.getByRole('button', {
				exact: true,
				name: 'Format',
			});

			await button.click();
			await until(
				async () => (await text()).includes('from "./health.ts"'),
				'the quotes are the same',
			);
			await button.click();
			await toast('It was formatted already').waitFor();
		},
	);

	await check(
		'a text that is wrong stays, and its line is told',
		async () => {
			await editor().click();
			await page.keyboard.press('Control+Home');
			await page.keyboard.type('let = = 1;\n');

			const before = await text();

			await page.keyboard.press('Shift+Alt+F');
			await toast(/^Line 1: /u).waitFor();
			expect((await text()) === before, 'it changed');
			await shot('03-wrong');
		},
	);

	await check('the cursor stays where it was', async () => {
		await open('limits.json');
		await editor().click();
		await page.keyboard.press('Control+A');
		await page.keyboard.type('{"a":1,\n"b": 2}');
		await page.keyboard.press('Shift+Alt+F');
		await until(
			async () => /^\{\n\s+"a": 1,\n\s+"b": 2\n\}/u.test(await text()),
			'it is not formatted',
		);
		await page.keyboard.type('!');
		expect(
			/^\{\n\s+"a": 1,\n\s+"b": 2(?:!\n\}|\n!?\}!?)/u.test(
				await text(),
			) && (await text()).includes('!'),
			`it was typed elsewhere: ${await text()}`,
		);
	});
} finally {
	await browser.close();
}

for (const { error, name, ok } of results)
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${error ? ` - ${error}` : ''}`);
for (const problem of problems) console.log(`PROBLEM ${problem}`);

process.exitCode = results.some(({ ok }) => !ok) || problems.length > 0 ? 1 : 0;
