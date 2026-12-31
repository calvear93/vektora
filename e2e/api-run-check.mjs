#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what is done with
 * many requests: the code of one in each language, what an import would make before it
 * makes it, a collection that is run with its order, its times and its data, only what
 * failed again, and what is exported. The core is imitated
 * (src/app/ipc/run-collection.demo.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/api-run-check.mjs [--shots <dir>]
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
		viewport: { height: 820, width: 1480 },
	});
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const field = (name) => page.getByRole('textbox', { exact: true, name });
	const client = page.locator('[data-api-client]').last();
	const row = (name) => panel.getByRole('treeitem', { name });
	const menu = (name) => page.getByRole('menuitem', { exact: true, name });
	const dialog = (name) => page.getByRole('dialog', { name });
	const panel = page.locator('aside[data-side="left"]');

	page.setDefaultTimeout(5000);
	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
	await page.goto(url, { timeout: 40_000, waitUntil: 'networkidle' });
	await page
		.getByRole('button', { name: /^New terminal/u })
		.first()
		.click();
	await page.keyboard.press('Control+Shift+H');
	await row(/List the users/u).waitFor();

	await check(
		'a request is written as code, with no secret in it',
		async () => {
			await row(/List the users/u).click({ button: 'right' });
			await menu('Generate code').click();

			const code = dialog('Generate code');

			for (const [language, wanted] of [
				['curl', 'curl'],
				['Python · requests', 'import requests'],
				['Go · net/http', 'package main'],
				['ObjectScript · %Net.HttpRequest', '%Net.HttpRequest'],
			]) {
				await code
					.getByRole('radio', { exact: true, name: language })
					.click();
				await code
					.getByRole('textbox', { name: `Code for ${language}` })
					.getByText(wanted)
					.first()
					.waitFor();
			}

			await code
				.getByText('It reads from the environment: API_TOKEN')
				.waitFor();
			await shot('1-code');
			await page.keyboard.press('ArrowUp');
			await page.keyboard.press('Escape');
			await code.waitFor({ state: 'hidden' });
		},
	);

	await check('an import is told before it is made', async () => {
		await panel.getByRole('button', { name: 'Add requests' }).click();
		await menu('Import requests').click();

		const ask = dialog('Import requests');

		await ask
			.getByRole('textbox', { name: 'Or paste its text here' })
			.fill('{"what": 1}');
		await ask.getByRole('button', { exact: true, name: 'Read' }).click();
		await ask.getByText('This is not of Postman').waitFor();
		await ask.locator('input[type="file"]').setInputFiles({
			buffer: Buffer.from(
				JSON.stringify({
					info: {
						name: 'Clinic API',
						schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
					},
					auth: {
						bearer: [{ key: 'token', value: 'never-shown-9f8e7d' }],
						type: 'bearer',
					},
					item: [
						{
							name: 'Patients',
							request: {
								method: 'GET',
								url: {
									raw: 'https://api.example.com/patients',
								},
							},
						},
						{
							name: 'Beds',
							item: [
								{
									name: 'Add a bed',
									request: {
										method: 'POST',
										url: 'https://api.example.com/beds',
									},
								},
							],
						},
					],
				}),
			),
			mimeType: 'application/json',
			name: 'clinic.json',
		});
		await ask.getByText('Postman: Clinic API').waitFor();
		await ask.getByText('Patients', { exact: true }).waitFor();
		await ask.getByRole('region', { name: 'Secrets' }).waitFor();
		await shot('2-import');
		expect(
			!(await page.content()).includes('never-shown-9f8e7d'),
			'the credential is on the page',
		);
		await ask.getByRole('button', { name: 'Import 2 requests' }).click();
		await page.getByText('2 requests imported').waitFor();
		await row(/Add a bed/u).waitFor();
		await client.getByRole('tab', { name: /Patients/u }).waitFor();
		await client
			.getByRole('button', { name: 'More of this request' })
			.click();
		await menu('See the text of the file').click();

		const text = await page
			.getByRole('textbox', { name: /^Text of / })
			.last()
			.innerText();

		expect(
			text.includes('{{secret:') && !text.includes('never-shown'),
			`the file has the credential: ${text}`,
		);
	});

	const run = client.locator('[data-run]');
	const list = run.getByRole('list', { exact: true, name: 'Requests' });
	const outcome = run.locator('[aria-live="polite"]');

	await check('a folder is run, once it is trusted, one by one', async () => {
		await row(/^docs/u).click({ button: 'right' });
		await menu('Run all of it').click();
		await list.getByText('List the users').waitFor();
		await list.getByText('ACCESS_TOKEN takes $.access_token').waitFor();
		await shot('3-plan');
		await run.getByRole('button', { exact: true, name: 'Run' }).click();
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: 'Trust and send' })
			.click();
		await run.getByRole('button', { name: 'Stop' }).waitFor();
		await shot('4-running');
		await run.getByRole('button', { name: 'Report' }).waitFor();
		await outcome.getByText(/passed/u).waitFor();

		const results = run.getByRole('list', { name: 'Results' });

		await results.getByRole('button', { name: /My user/u }).click();
		await run
			.getByRole('region', { name: 'Answer of My user' })
			.getByText('200', { exact: true })
			.first()
			.waitFor();
		await shot('5-results');
	});

	await check(
		'the order, the choice, the times and the data count',
		async () => {
			await run
				.getByRole('radio', { name: 'Requests' })
				.click({ force: true });

			const grip = list.getByRole('button', { name: 'Move Add a user' });

			await grip.focus();
			await page.keyboard.press('ArrowUp');

			const names = await list.getByRole('listitem').allInnerTexts();

			expect(
				names.findIndex((name) => name.includes('Add a user')) <
					names.findIndex((name) => name.includes('List the users')),
				`it did not move: ${names.join(' | ')}`,
			);

			for (const box of await list.getByRole('checkbox').all())
				if (
					(await box.isEnabled()) &&
					!(await box.getAttribute('aria-label')).endsWith(
						'Add a user',
					)
				)
					await box.uncheck({ force: true });

			await run.getByRole('spinbutton', { name: 'Times' }).fill('2');
			await run.locator('input[type="file"]').setInputFiles({
				buffer: Buffer.from('name\nAna\nLuis\n'),
				mimeType: 'text/csv',
				name: 'people.csv',
			});
			await run.getByText('people.csv').waitFor();
			await run.getByRole('button', { exact: true, name: 'Run' }).click();
			await outcome.getByText('4 passed').waitFor();
			await run.getByText('Time 2, row 2').waitFor();
			await shot('6-data');
		},
	);

	await check('what failed goes again on its own', async () => {
		await row(/users\.http/u)
			.getByRole('button', { name: /^New request/u })
			.click();

		const address = client.getByRole('textbox', {
			exact: true,
			name: 'Address',
		});

		await address.click();
		await page.keyboard.press('Control+A');
		await page.keyboard.type('https://api.example.com/missing');
		await client
			.getByRole('tablist', { name: 'API client' })
			.getByRole('tab', { name: /^docs/u })
			.click();
		await list.or(run.getByRole('list', { name: 'Results' })).waitFor();
		await run.getByRole('button', { name: 'Without data' }).click();
		await run.getByRole('spinbutton', { name: 'Times' }).fill('1');
		await run
			.getByRole('radio', { name: 'Requests' })
			.click({ force: true });
		await list.getByText('New request').waitFor();
		await run.getByRole('button', { exact: true, name: 'Run' }).click();
		await outcome.getByText('1 failed').waitFor();
		await run.getByRole('button', { name: 'Report' }).waitFor();
		await outcome.getByRole('button', { name: '1 failed' }).click();
		expect(
			(await run
				.getByRole('list', { name: 'Results' })
				.getByRole('button')
				.count()) === 1,
			'more than what failed is on show',
		);
		await run
			.getByRole('button', { name: 'Run again what failed' })
			.click();
		await run
			.getByRole('button', { name: 'Run again what failed' })
			.waitFor();
		await outcome.getByText('1 passed').waitFor();
		await shot('7-again');
	});

	await check('a report and a collection are written to files', async () => {
		const save = () =>
			page
				.locator('dialog[open]')
				.last()
				.getByRole('button', { name: 'Save' })
				.click();

		await run.getByRole('button', { name: 'Report' }).click();
		await menu('JUnit (XML)').click();
		await save();
		await page.getByText(/Saved in .*docs-report\.xml/u).waitFor();
		// the dialog is still leaving: a press now would go to it
		await page.locator('dialog[open]').waitFor({ state: 'detached' });
		await row(/^docs/u).click({ button: 'right' });
		await menu('Export as').click();
		await menu('OpenAPI').click();
		await save();
		await page.getByText(/Saved in .*docs\.openapi\.yaml/u).waitFor();
		await shot('8-saved');
	});

	await check(
		'a server is tried with many at once, once it is asked for, and told in numbers',
		async () => {
			const options = run.locator('[data-load-options]');
			const told = run.locator('[data-load-results]');

			// the dialog of the step before is still leaving
			await page.locator('dialog[open]').waitFor({ state: 'detached' });
			await run
				.getByRole('radio', { exact: true, name: 'Performance' })
				.check();
			// the lightest one first: one alone, and nothing to ask for
			expect(
				await options
					.getByRole('radio', { exact: true, name: 'Smoke' })
					.isChecked(),
				'a try does not start as the lightest one',
			);
			await options
				.getByRole('radio', { exact: true, name: 'Spike' })
				.check();
			await options.getByText(/how it takes a rush/u).waitFor();
			// one that is asked for more often than the others
			const weights = run.getByRole('spinbutton', {
				name: /^How many times/u,
			});

			expect((await weights.count()) > 1, 'a request has no weight');
			await weights.first().fill('3');
			await weights.first().press('Tab');
			expect(
				(await weights.first().inputValue()) === '3',
				'the weight of a request is not kept',
			);
			await shot('8-load-options');
			await run.getByRole('button', { exact: true, name: 'Run' }).click();

			const ask = page.getByRole('alertdialog');

			await ask.getByText(/20 will ask at once for 30 s/u).waitFor();
			await ask.getByRole('button', { name: 'Cancel' }).click();
			expect(
				(await told.count()) === 0,
				'a try that was not agreed to was started',
			);
			await run.getByRole('button', { exact: true, name: 'Run' }).click();
			await ask.getByRole('button', { exact: true, name: 'Run' }).click();
			await run.getByRole('button', { name: 'Stop' }).waitFor();
			await told.getByText('Second by second').waitFor();
			await told
				.getByText('Why they failed')
				.waitFor({ timeout: 15_000 });
			await told.getByText('p99').first().waitFor();
			await told.getByText('503').waitFor();
			await told
				.getByText('The answer was an error (400 or more)')
				.waitFor();
			expect(
				(await told
					.getByRole('list')
					.first()
					.getByRole('listitem')
					.count()) === 30,
				'not every second of the try is drawn',
			);
			expect(
				await told.evaluate(
					(node) => node.scrollWidth <= node.clientWidth,
				),
				'what a try tells does not fit its pane',
			);
			await shot('8-load-results');
			// its figures are taken to a spreadsheet
			await run
				.getByRole('button', { exact: true, name: 'Export' })
				.click();
			await page
				.getByRole('menuitem', { name: 'Second by second (CSV)' })
				.waitFor();
			await page.keyboard.press('Escape');
			await run.getByRole('radio', { exact: true, name: 'Run' }).check();
			await run.getByRole('button', { name: 'Report' }).waitFor();
		},
	);

	await check('an answer is kept as an example, and compared', async () => {
		await row(/List the users/u).dblclick();
		await client.getByRole('button', { name: /^Send List/u }).click();
		await client
			.getByRole('button', { name: 'Keep it as an example' })
			.click();
		await page.getByText(/Saved in .*list-the-users\.200\.json/u).waitFor();
		await client.getByRole('tab', { name: /^Examples/u }).click();
		await client
			.getByRole('list', { name: 'Examples' })
			.getByText('list-the-users.200.json', { exact: true })
			.waitFor();
		await shot('10-examples');
		await client
			.getByRole('button', { name: 'Compare with another answer' })
			.click();
		await menu('list-the-users.200.json').click();
		await dialog('Compare with another answer').waitFor();
		await page.keyboard.press('Escape');
		await client
			.getByRole('button', { name: /^Take list-the-users/u })
			.click();
		await client.getByRole('tab', { name: /^Examples/u }).waitFor({
			state: 'hidden',
		});
	});

	await check('a run fits 900 px and dark', async () => {
		await page.emulateMedia({ colorScheme: 'dark' });
		await page.setViewportSize({ height: 700, width: 900 });
		await page.waitForTimeout(300);
		await shot('9-narrow');

		const wide = await client.evaluate(
			(node) => node.scrollWidth - node.clientWidth,
		);

		expect(
			wide <= 1,
			`it is ${wide} px wider: ${await client.evaluate((node) =>
				[...node.querySelectorAll(':not([role="tablist"] *)')]
					.filter(
						(one) =>
							one.getBoundingClientRect().right >
							node.getBoundingClientRect().right + 1,
					)
					.map((one) => one.className)
					.slice(0, 6)
					.join(', '),
			)}`,
		);
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
