#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the client of APIs:
 * its tabs, a request built from nothing, the names offered while it is written, a
 * variable and a secret made on the way, a request that needs another one first, the
 * answer as a tree and as a table, the tree of requests and what is dragged in it, the
 * history. The core is imitated
 * (src/app/ipc/http.demo.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/http-check.mjs [--shots <dir>]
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
	const form = () =>
		client.getByRole('region', { exact: true, name: 'Request' });
	const part = (name) =>
		form().getByRole('tab', { name: new RegExp(`^${name}`, 'u') });
	const open = client.getByRole('tablist', { name: 'API client' });
	const row = (name) => panel.getByRole('treeitem', { name });
	const view = (name) => panel.getByRole('radio', { exact: true, name });
	const menu = (name) => page.getByRole('menuitem', { exact: true, name });
	/** Sees the file of the request as text, and goes back to its form. */
	const seeText = async () => {
		await client
			.getByRole('button', { exact: true, name: 'More of this request' })
			.click();
		await menu('See the text of the file').click();
		await page.getByRole('textbox', { name: /^Text of / }).waitFor();
	};
	const seeForm = () => open.getByRole('tab').first().click();
	const send = () =>
		client
			.getByRole('button', { name: /^Send /u })
			.first()
			.click();
	const pickMethod = async (method) => {
		await client.getByRole('button', { name: /^Method: / }).click();
		await page
			.getByRole('menuitemcheckbox', { exact: true, name: method })
			.click();
	};
	const source = () =>
		page
			.getByRole('textbox', { name: /^Text of / })
			.last()
			.innerText();
	const offers = page.locator('.cm-tooltip-autocomplete');

	page.setDefaultTimeout(4000);
	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
	await page.goto(url, { timeout: 20_000, waitUntil: 'networkidle' });
	await page.evaluate(() => document.fonts.ready);

	// a window opens on its home view: a terminal says which folder is on show
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await page.getByRole('tab').first().waitFor();

	const panel = page.locator('aside[data-side="left"]');

	await check(
		'the panel lists the requests of the folder, and what they use',
		async () => {
			await page.keyboard.press('Control+Shift+H');
			await row(/List the users/u).waitFor();
			await shot('1-panel');
			await panel
				.getByRole('textbox', { name: 'Find a request' })
				.fill('add us');
			await row(/Log in/u).waitFor({ state: 'detached' });
			await row(/Add a user/u).waitFor();
			await panel
				.getByRole('textbox', { name: 'Find a request' })
				.fill('');
			await view('Values').click({ force: true });
			await panel
				.getByRole('region', { exact: true, name: 'Variables' })
				.getByText('version')
				.waitFor();
			await panel
				.getByRole('region', { exact: true, name: 'Secrets' })
				.getByText('API_TOKEN')
				.waitFor();
			await view('Collections').click({ force: true });
		},
	);

	await check('one click looks at a request, two keep it open', async () => {
		await row(/List the users/u).click();
		await open.getByRole('tab', { name: /List the users/u }).waitFor();
		await row(/Add a user/u).click();
		await open.getByRole('tab', { name: /Add a user/u }).waitFor();
		expect(
			(await open.getByRole('tab').count()) === 1,
			'the one that was looked at stays',
		);
		await row(/Add a user/u).dblclick();
		await row(/My user/u).click();
		await open.getByRole('tab', { name: /My user/u }).waitFor();
		expect(
			(await open.getByRole('tab').count()) === 2,
			'the one that was kept is gone',
		);
		// the arrows go through them, and the middle button closes
		await open.getByRole('tab', { selected: true }).focus();
		await page.keyboard.press('ArrowLeft');
		await open
			.getByRole('tab', { name: /Add a user/u, selected: true })
			.waitFor();
		await open
			.getByRole('tab', { name: /My user/u })
			.click({ button: 'middle' });
		await open
			.getByRole('tab', { name: /My user/u })
			.waitFor({ state: 'detached' });
		await open
			.getByRole('tab', { name: /Add a user/u })
			.click({ button: 'middle' });
		await client.getByText('Send your first request').waitFor();
		await shot('2-empty');
	});

	await check(
		'a request is built from nothing, and the text follows',
		async () => {
			await client.getByRole('button', { name: 'New request' }).click();
			await pickMethod('POST');
			await field('Address').click();
			await page.keyboard.press('Control+A');
			await page.keyboard.type('https://api.example.com/users?page=1');
			await part('Params').click();
			expect(
				(await field('Params: name 1').innerText()) === 'page',
				'the address does not fill the table',
			);

			await field('Params: name 2').click();
			await page.keyboard.type('size');
			await field('Params: value 2').click();
			await page.keyboard.type('20');
			expect(
				(await field('Address').innerText()).endsWith(
					'?page=1&size=20',
				),
				`the table does not fill the address: ${await field('Address').innerText()}`,
			);

			await part('Headers').click();
			await field('Headers: name 1').click();
			await page.keyboard.press('Control+A');
			await page.keyboard.type('X-Team');
			await page.keyboard.press('Escape');
			await field('Headers: value 1').click();
			await page.keyboard.press('Control+A');
			await page.keyboard.type('clinic');
			await form()
				.getByRole('textbox', { name: 'Description: X-Team' })
				.fill('Who asks');
			await page.keyboard.press('Tab');
			await part('Body').click();
			await form()
				.getByRole('combobox', { name: 'Kind of body' })
				.selectOption('json');
			await field('Body of the request').click();
			await page.keyboard.press('Control+A');
			await page.keyboard.type('{"name":"Ana"');
			await form().getByText('Not JSON yet').waitFor();
			await page.keyboard.press('Control+A');
			await page.keyboard.type('{"name":"Ana","tags":[1]');
			// the editor may close what it opens: what matters is that it reads
			if (await form().getByText('Not JSON yet').isVisible())
				await page.keyboard.type('}');
			await form().getByRole('button', { name: 'Format' }).click();
			await open.getByText('not saved').waitFor({ state: 'attached' });
			await shot('3-built');
			await seeText();

			const text = await source();

			for (const wanted of [
				'POST https://api.example.com/users?page=1&size=20',
				'X-Team: clinic',
				'# @note header X-Team: Who asks',
				'"name": "Ana"',
			])
				expect(
					text.includes(wanted),
					`the text has no ${wanted}: ${text}`,
				);

			await seeForm();
		},
	);

	await check(
		'names are offered from {{ and from [[, and written as {{ }}',
		async () => {
			await part('Headers').click();
			await field('Headers: value 1').click();
			await page.keyboard.press('Control+A');
			await page.keyboard.type('[[vers');
			await offers.getByText('version', { exact: true }).waitFor();
			await shot('4-offers');
			// the list takes no key in its first moment: it may not have been seen yet
			await page.waitForTimeout(150);
			await page.keyboard.press('Enter');
			expect(
				(await field('Headers: value 1').innerText()) === '{{version}}',
				`it wrote ${await field('Headers: value 1').innerText()}`,
			);
			await page.keyboard.press('Control+A');
			await page.keyboard.type('{{API_T');
			await offers.getByText('API_TOKEN').first().waitFor();
			await page.waitForTimeout(150);
			await page.keyboard.press('Enter');
			expect(
				(await field('Headers: value 1').innerText()) ===
					'{{secret:API_TOKEN}}',
				`it wrote ${await field('Headers: value 1').innerText()}`,
			);
		},
	);

	await check('the text offers them too', async () => {
		await seeText();

		const editor = page.getByRole('textbox', { name: /^Text of / }).last();

		await editor.click();
		await page.keyboard.press('Control+End');
		await page.keyboard.type('\n# [[vers');
		await offers.getByText('version', { exact: true }).waitFor();
		await page.waitForTimeout(150);
		await page.keyboard.press('Enter');
		expect(
			(await editor.innerText()).includes('# {{version}}'),
			'it is not written in the text',
		);
		await seeForm();
		await part('Headers').click();
	});

	await check(
		'a secret that is missing is made on the way, for the host of the request',
		async () => {
			await field('Headers: value 1').click();
			await page.keyboard.press('Control+A');
			await page.keyboard.type('{{CLINIC_KEY');
			await offers.getByText('Create secret CLINIC_KEY').click();

			const dialog = page.getByRole('dialog', { name: 'New secret' });

			await dialog.waitFor();
			expect(
				(await dialog
					.locator('textarea[name="hosts"]')
					.inputValue()) === 'api.example.com',
				'its host is not the one of the request',
			);
			await dialog
				.locator('input[name="value"]')
				.fill('never-shown-clinic');
			await shot('5-secret');
			await dialog.getByRole('button', { name: 'Save' }).click();
			await dialog.waitFor({ state: 'hidden' });
			await view('Values').click({ force: true });
			await panel.getByText('CLINIC_KEY').waitFor();
			await send();
			await client.getByText('1 secret hidden').waitFor();
			expect(
				!(await page.content()).includes('never-shown-clinic'),
				'the secret is in the page',
			);
		},
	);

	await check('a variable that is missing is made on the way', async () => {
		await field('Headers: value 1').click();
		await page.keyboard.press('Control+A');
		await page.keyboard.type('{{ward');
		await offers.getByText('Create variable ward').click();

		const dialog = page.locator('dialog[open]').last();

		await dialog.getByLabel('Value of ward').fill('north');
		await dialog.getByRole('button', { name: 'Save' }).click();
		await dialog.waitFor({ state: 'hidden' });
		await panel.getByText('ward', { exact: true }).waitFor();
		await send();
		await client.getByText('north').first().waitFor();
		await view('Collections').click({ force: true });
	});

	await check('a curl that is pasted is the request', async () => {
		await field('Address').click();
		await page.keyboard.press('Control+A');
		await page.evaluate(() => {
			const data = new DataTransfer();

			data.setData(
				'text/plain',
				"curl -X PUT 'https://api.example.com/pets/7' -H 'Accept: text/html' -d 'a=1'",
			);
			document.activeElement.dispatchEvent(
				new ClipboardEvent('paste', {
					bubbles: true,
					cancelable: true,
					clipboardData: data,
				}),
			);
		});
		await client.getByRole('button', { name: 'Method: PUT' }).waitFor();
		expect(
			(await field('Address').innerText()) ===
				'https://api.example.com/pets/7',
			'the address is not the one of the curl',
		);
	});

	await check(
		'an answer is seen as a tree and as a table, and is gone through',
		async () => {
			await pickMethod('GET');
			await field('Address').click();
			await page.keyboard.press('Control+A');
			await page.keyboard.type('https://api.example.com/wards');
			await page.keyboard.press('Control+Enter');

			const answer = client.locator('[data-answer]');

			// a number longer than a script holds is told as it came
			await answer.getByText('9007199254740993').first().waitFor();
			// it opens as what it says it is, and its own view is named after it
			expect(
				await answer
					.getByRole('radio', { exact: true, name: 'JSON' })
					.isChecked(),
				'an answer that is JSON does not open as JSON',
			);
			await answer
				.getByRole('radio', { exact: true, name: 'Tree' })
				.check({ force: true });
			await answer
				.getByRole('textbox', { name: /^Filter by path/u })
				.fill('[*].name');
			await answer.getByText('Day care').first().waitFor();
			await answer
				.getByText('9007199254740993')
				.first()
				.waitFor({ state: 'detached' });
			await answer
				.getByRole('textbox', { name: /^Filter by path/u })
				.fill('');
			await answer
				.getByRole('radio', { exact: true, name: 'Table' })
				.click({ force: true });
			await answer.getByRole('columnheader', { name: 'beds' }).waitFor();
			await shot('6-table');
		},
	);

	await check(
		'where the time of an answer went is told, beside its answers of before',
		async () => {
			const answer = client.locator('[data-answer]');
			const timing = answer.locator('[data-timing]');

			// asked again: there is an answer of before to set it beside
			await page.keyboard.press('Control+Enter');
			await answer.getByRole('tab', { name: /^Timing/u }).click();
			await timing.getByText('First byte').waitFor();
			await timing.getByText('Securing (TLS)').waitFor();
			await timing
				.getByText(/Most of the time went in: Waiting/u)
				.waitFor();
			expect(
				(await timing.getByRole('listitem').count()) >= 2,
				'the answers of before are not set beside this one',
			);
			expect(
				await timing.evaluate(
					(node) => node.scrollWidth <= node.clientWidth,
				),
				'the timing does not fit its panel',
			);
			await shot('6-timing');
			await answer.getByRole('tab', { name: /^Body/u }).click();
		},
	);

	await check(
		'a request runs the one it needs first, once it is trusted, and its tests are told',
		async () => {
			await row(/My user/u).dblclick();
			await field('Address')
				.filter({ hasText: '/me?full=true' })
				.waitFor();
			await field('Address').click();
			await page.keyboard.press('Control+Enter');

			const ask = page.getByRole('alertdialog');

			await ask.getByText('Do you trust this file?').waitFor();
			await shot('7-trust');
			await ask.getByRole('button', { name: 'Trust and send' }).click();

			const answer = client.getByRole('region', {
				name: 'Answer of My user',
			});

			await answer.getByText('200', { exact: true }).first().waitFor();
			await answer
				.getByText('Bearer [secret:ACCESS_TOKEN]')
				.first()
				.waitFor();
			await shot('8-chain');
			await answer.getByRole('tab', { name: /^Steps/u }).click();
			await answer
				.locator('summary')
				.filter({ hasText: 'Log in' })
				.waitFor();
			await answer.getByRole('tab', { name: /^Tests/u }).click();
			await answer.getByText('it answers').waitFor();
			// trusted once, it is not asked again
			await send();
			expect(!(await ask.isVisible()), 'it asks again');
			await view('Values').click({ force: true });

			const session = panel.getByRole('region', { name: 'This session' });

			await session.getByText('ACCESS_TOKEN').waitFor();
			await session.getByRole('button', { name: 'Forget' }).click();
			await session.waitFor({ state: 'detached' });
			await view('Collections').click({ force: true });
		},
	);

	await check('what goes before and after is on its part', async () => {
		await part('Before').click();
		await form().getByText('POST Log in').last().waitFor();
		await part('After').click();
		await field('Script after the answer').getByText('pm.test').waitFor();
		await shot('9-after');
		await row(/Log in/u).click();
		await part('After').click();

		const kept = client.getByRole('group', { name: 'Keep of the answer' });

		expect(
			(await kept.getByLabel('Name of what is kept 1').inputValue()) ===
				'ACCESS_TOKEN' &&
				(await kept
					.getByLabel('Hosts of ACCESS_TOKEN')
					.inputValue()) === 'api.example.com',
			'what is kept is not in the table',
		);
	});

	await check('a request that takes long is cancelled', async () => {
		await row(/users\.http/u)
			.getByRole('button', { name: /^New request/u })
			.click();
		await field('Address').click();
		await page.keyboard.press('Control+A');
		await page.keyboard.type('https://api.example.com/slow');
		await page.keyboard.press('Control+Enter');
		await client.getByRole('button', { name: 'Cancel' }).first().click();
		// stopped by the person: said as that, not as something that failed
		await client.getByText('You stopped it before it answered.').waitFor();
	});

	await check(
		'a request is dragged before another, and to another file',
		async () => {
			const names = async () =>
				(await panel.getByRole('treeitem').allInnerTexts()).map(
					(text) => text.replaceAll(/\s+/gu, ' ').trim(),
				);
			const drag = async (from, to, at) => {
				const start = await row(from).boundingBox();

				await page.mouse.move(start.x + 90, start.y + 12);
				await page.mouse.down();
				await page.mouse.move(start.x + 94, start.y + 24, { steps: 4 });

				const end = await row(to).boundingBox();

				await page.mouse.move(end.x + 90, end.y + end.height * at, {
					steps: 8,
				});
				await page.waitForTimeout(80);
				if (at < 0.5) await shot('10-drag');
				await page.mouse.up();
				await page.waitForTimeout(400);
			};

			await drag(/Add a user/u, /List the users/u, 0.2);

			const first = await names();

			expect(
				first.findIndex((name) => name.includes('Add a user')) <
					first.findIndex((name) => name.includes('List the users')),
				`it did not move: ${first.join(' | ')}`,
			);
			await drag(/Add a user/u, /Log in/u, 0.8);

			const second = await names();
			const at = second.findIndex((name) => name.includes('Add a user'));

			expect(
				second[at - 1]?.includes('Log in') &&
					second.filter((name) => name.includes('Add a user'))
						.length === 1,
				`it did not go to the other file: ${second.join(' | ')}`,
			);
		},
	);

	await check('what was sent is in the history, by day', async () => {
		await view('History').click({ force: true });

		const today = panel.getByRole('region', { name: 'Today' });

		await today
			.getByRole('button', { name: /My user/u })
			.first()
			.waitFor();
		await shot('11-history');
		await today
			.getByRole('button', { name: /My user/u })
			.first()
			.click();
		await field('Address').filter({ hasText: '/me?full=true' }).waitFor();
		await view('Collections').click({ force: true });
	});

	await check(
		'what is not saved is asked about before it is closed',
		async () => {
			const draft = open
				.getByRole('tab')
				.filter({ hasText: 'not saved' })
				.first();
			const count = await open.getByRole('tab').count();

			// every tab of the draft but one: closing the last one is what loses it
			await draft.click({ button: 'middle' });

			const ask = page.getByRole('alertdialog');

			if (!(await ask.isVisible())) {
				await page.waitForTimeout(300);
				if ((await open.getByRole('tab').count()) < count)
					await open
						.getByRole('tab')
						.filter({ hasText: 'not saved' })
						.first()
						.click({ button: 'middle' });
			}

			await ask.waitFor();
			await ask.getByRole('button', { name: 'Cancel' }).click();
			await ask.waitFor({ state: 'hidden' });
		},
	);

	await check(
		'the search finds requests, variables and secrets',
		async () => {
			const search = page.getByRole('combobox', { name: 'Search' });

			for (const [typed, option] of [
				['My user', /My user/u],
				['ward', /^ward/u],
				['CLINIC_KEY', /^CLINIC_KEY/u],
			]) {
				await page.keyboard.press('Control+Shift+K');
				await search.fill(typed);
				await page
					.getByRole('option', { name: option })
					.first()
					.waitFor();
				await page.keyboard.press('Escape');
				await page.keyboard.press('Escape');
			}
		},
	);

	await check(
		'the environment is told and changed, and the client fits dark and 900 px',
		async () => {
			await page.emulateMedia({ colorScheme: 'dark' });
			await page
				.locator('footer')
				.getByRole('button', { name: /^Environment of the requests/u })
				.waitFor();
			await client
				.getByRole('button', { name: /^Environment of the requests/u })
				.click();
			await client.getByRole('button', { name: 'qa' }).click();
			await client
				.getByRole('button', {
					name: 'Environment of the requests: qa',
				})
				.waitFor();
			await page.keyboard.press('Control+Shift+H');
			await page.setViewportSize({ height: 700, width: 900 });
			await page.waitForTimeout(300);
			await shot('12-narrow');

			const wide = await client.evaluate(
				(node) => node.scrollWidth - node.clientWidth,
			);

			expect(wide <= 1, `it is ${wide} px wider than its place`);
			await field('Address').waitFor();
		},
	);
	await check(
		'a collection is copied, renamed and deleted, and its folder is told',
		async () => {
			// the step before left the window narrow, and the panel shut with it
			await page.setViewportSize({ height: 820, width: 1480 });
			if (!(await panel.isVisible()))
				await page.keyboard.press('Control+Shift+H');
			await view('Collections').click();
			// the panel settles first: a menu shuts when what is under it moves
			await page.waitForTimeout(500);

			const place = panel.locator(
				'button[title^="The collections are the .http files"]',
			);

			expect(
				(await place.innerText()).trim().length > 0,
				'the folder of the collections is not told',
			);
			await row(/^users\.http/u).click({
				button: 'right',
				position: { x: 60, y: 10 },
			});
			await menu('Duplicate').click();
			await row(/^users \(copy\)\.http/u).waitFor();
			// the name of the copy is taken: the next one has a number
			await row(/^users\.http/u).click({
				button: 'right',
				position: { x: 60, y: 10 },
			});
			await menu('Duplicate').click();
			await row(/^users \(copy 2\)\.http/u).waitFor();
			await row(/^users \(copy 2\)\.http/u).click({
				button: 'right',
				position: { x: 60, y: 10 },
			});
			await menu('Rename').click();

			const dialog = page.getByRole('dialog');

			// with no extension given, it stays a file of requests
			await dialog.getByRole('textbox').fill('team');
			await dialog.getByRole('button', { name: 'Rename' }).click();
			await row(/^team\.http/u).waitFor();
			await shot('9-collections');
			// the list was just read again: it settles before its menu is asked for
			await page.waitForTimeout(500);
			await row(/^team\.http/u).click({
				button: 'right',
				position: { x: 60, y: 10 },
			});
			await menu('Delete').click();
			await page
				.getByRole('alertdialog')
				.getByRole('button', { name: 'Delete' })
				.click();
			await row(/^team\.http/u).waitFor({ state: 'detached' });
			await row(/^users \(copy\)\.http/u).waitFor();
		},
	);
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
