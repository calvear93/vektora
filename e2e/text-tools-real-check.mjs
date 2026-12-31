#!/usr/bin/env node
// @ts-check
/**
 * Checks, in the real app, what the imitated core cannot say: that writing in the table
 * of a CSV leaves every other byte of the file as it was, how it goes with 100,000 rows,
 * the ICU of Windows behind the panel of regular expressions, and the spelling with the
 * dictionaries it ships.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/text-tools-real-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CDP_PORT (9403).
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9403);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
const root = mkdtempSync(join(tmpdir(), 'vektora-text-'));
const config = join(root, 'config');
const work = join(root, 'work');
// a mark at the start, two kinds of end of line, quotes nobody needs, one inside another,
// a line break in a cell, and no end of line at the end
const VISITS =
	'\uFEFFrut;"name";note\r\n01.234.567-8;Ángela;"a ""b"" c"\r\n9.876.543-2;"Bruno";"two\nlines"\n7.654.321-0;Carla;last';
const ROWS = 100_000;
const BIG = `id;name;amount\r\n${Array.from({ length: ROWS }, (_, at) => `${at + 1};"N${at + 1}";${at % 9}`).join('\r\n')}\r\n`;

mkdirSync(config);
mkdirSync(work);
writeFileSync(join(work, 'visits.csv'), VISITS);
writeFileSync(join(work, 'big.csv'), BIG);
writeFileSync(
	join(work, 'words.md'),
	'# Atención\n\nEl paciente llegó cantándoselo a la niña. The patients were discharged yesterday.\n\nEl camion y la atencion, recieve.\n',
);
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({ language: 'en', window: { railOffered: true } }),
);

const env = { ...process.env };

for (const name of Object.keys(env))
	if (/^VEKTORA_(?:PANE|KEY|PORT|LINK)|^CLAUDE_CODE_SSE_PORT$/u.test(name))
		delete env[name];

const app = spawn(process.env.VEKTORA_EXE ?? '', [work], {
	stdio: 'ignore',
	env: {
		...env,
		// the theme of the app is written in the folder of Claude: not in the one of the person
		CLAUDE_CONFIG_DIR: join(config, 'claude'),
		VEKTORA_CONFIG_DIR: config,
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
	},
});
let browser;

try {
	for (let tries = 0; !browser; tries++)
		try {
			browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
		} catch (error) {
			if (tries > 60) throw error;
			await sleep(500);
		}

	const page = browser
		.contexts()
		.flatMap((context) => context.pages())
		.find((one) => !one.url().startsWith('devtools'));

	page.setDefaultTimeout(15_000);

	const check = async (name, run) => {
		try {
			results.push({ name, ok: true, ...(await run()) });
		} catch (error) {
			results.push({
				error: String(error).split('\n').slice(0, 4).join(' / '),
				name,
				ok: false,
			});
			if (shots)
				await page.screenshot({
					path: join(shots, `text-failed-${results.length}.png`),
				});
			await page.keyboard.press('Escape');
		}
	};
	const same = (found, wanted) => {
		if (JSON.stringify(found) !== JSON.stringify(wanted))
			throw new Error(
				`${JSON.stringify(found)}, not ${JSON.stringify(wanted)}`.slice(
					0,
					600,
				),
			);
	};
	const open = async (name) => {
		await page.keyboard.press('Control+P');
		await page.getByRole('combobox', { name: 'Search' }).fill(name);
		await page
			.getByRole('option')
			.filter({ hasText: name })
			.first()
			.waitFor();
		await sleep(300);
		await page.keyboard.press('Enter');
	};
	const cell = (name) =>
		page.getByRole('gridcell', { exact: true, name }).last();
	const read = (name) => readFileSync(join(work, name), 'utf8');
	/** Waits for a file to be other than it was. */
	const saved = async (name, before) => {
		await page.keyboard.press('Control+s');
		for (let tries = 0; read(name) === before && tries < 60; tries++)
			await sleep(100);

		return read(name);
	};

	await startTerminal(page);
	await sleep(2500);

	await check(
		'a cell is written and the rest of the file stays as it was',
		async () => {
			await open('visits.csv');
			await cell('Ángela').click();
			await page.keyboard.type('Ana; María');
			await page.keyboard.press('Enter');
			same(
				await saved('visits.csv', VISITS),
				VISITS.replace('Ángela', '"Ana; María"'),
			);
			if (shots)
				await page.screenshot({ path: join(shots, 'text-csv.png') });
		},
	);

	await check(
		'100,000 rows open, go to the end and are written',
		async () => {
			const start = Date.now();

			await open('big.csv');
			await cell('N1').waitFor();

			const opened = Date.now() - start;

			await cell('N1').click();
			await page.keyboard.press('Control+End');
			await cell(`N${ROWS}`).waitFor();
			await cell(`N${ROWS}`).click();

			const writing = Date.now();

			await page.keyboard.type('Zoe');
			await page.keyboard.press('Enter');
			await cell('Zoe').waitFor();

			const wrote = Date.now() - writing;
			const now = await saved('big.csv', BIG);

			if (
				now !== BIG.replace(`"N${ROWS}"`, 'Zoe') &&
				now !== BIG.replace(`"N${ROWS}"`, '"Zoe"')
			)
				throw new Error('another part of the file changed');

			return { opened, wrote };
		},
	);

	await check(
		'what is wrong is told with the dictionaries it ships',
		async () => {
			await open('words.md');
			await page
				.getByRole('button', { exact: true, name: 'Edit' })
				.last()
				.click();
			await page.locator('.cm-misspelled').first().waitFor();
			await sleep(1200);
			same(await page.locator('.cm-misspelled').allTextContents(), [
				'camion',
				'atencion',
				'recieve',
			]);
			const wrong = page.locator('.cm-misspelled').last();

			// they are looked for as the pointer comes to the word
			await wrong.hover();
			await sleep(800);
			await wrong.click({ button: 'right' });
			await page.getByRole('menuitem', { name: 'receive' }).waitFor();
			await page.keyboard.press('Escape');
			if (shots)
				await page.screenshot({
					path: join(shots, 'text-spelling.png'),
				});
		},
	);

	await check(
		'the ICU of Windows runs what JavaScript does not',
		async () => {
			await page.keyboard.press('Control+Shift+P');
			await page
				.getByRole('combobox', { name: 'Search' })
				.fill('>Try a regular');
			await sleep(400);
			await page.keyboard.press('Enter');
			await page
				.getByRole('radio', { name: 'ICU · ObjectScript' })
				.check();
			// possessive, and a flag among it: only ICU has them
			await page.getByRole('textbox', { name: 'Expression' }).click();
			await page.keyboard.type('(?i)ñ\\p{L}++');
			await page.getByRole('textbox', { name: 'Text to try' }).click();
			await page.keyboard.type('Ñandú ñu 😀 año');
			await page.getByText('3 matches').waitFor();

			const told = await page
				.getByText(/It runs with the ICU/u)
				.innerText();

			if (shots)
				await page.screenshot({ path: join(shots, 'text-regex.png') });

			return { told };
		},
	);

	await check('one that would never end is stopped', async () => {
		await page.getByRole('textbox', { name: 'Expression' }).click();
		await page.keyboard.press('Control+A');
		await page.keyboard.type('(a+)+$');
		await page.getByRole('textbox', { name: 'Text to try' }).click();
		await page.keyboard.press('Control+A');
		await page.keyboard.type(`${'a'.repeat(34)}!`);
		await page.getByText('It took more than a second').waitFor();
	});
} catch (error) {
	results.push({ name: 'the check itself', ok: false, error: String(error) });
} finally {
	await browser?.close().catch(() => undefined);
	try {
		execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], {
			stdio: 'ignore',
		});
	} catch {
		// it had ended
	}
	await sleep(1500);
	rmSync(root, {
		force: true,
		maxRetries: 10,
		recursive: true,
		retryDelay: 400,
	});
}

console.log(JSON.stringify(results, null, 2));
process.exit(results.every(({ ok }) => ok) ? 0 : 1);
