#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the category of the
 * settings with the servers and the rules of Claude: where each comes from, a server
 * that is added and removed, one that is pasted, rules of a harness that win or have no
 * effect, and that nothing is started by looking.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/claude-tools-check.mjs [--shots <dir>]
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

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});
const results = [];

const run = async (theme) => {
	const page = await browser.newPage({
		colorScheme: theme,
		viewport: { height: 900, width: 1280 },
	});
	const problems = [];

	page.setDefaultTimeout(6000);
	page.on('pageerror', (error) => problems.push(String(error)));
	page.on('console', (message) => {
		if (message.type() === 'error') problems.push(message.text());
	});

	const shot = async (name) => {
		if (shots)
			await page.screenshot({
				path: join(shots, `${theme}-${name}.png`),
			});
	};
	const step = async (name, work) => {
		try {
			const wrong = await work();

			results.push({ name: `${theme}: ${name}`, ok: !wrong, wrong });
		} catch (error) {
			await shot(`failed-${results.length}`);
			results.push({
				name: `${theme}: ${name}`,
				ok: false,
				wrong: String(error).split('\n').slice(0, 4).join(' '),
			});
		}
	};
	// the tools of the person are listed apart, after the servers
	const row = (text) =>
		page
			.getByRole('region')
			.filter({ hasNot: page.getByRole('region') })
			.filter({
				hasNot: page.getByRole('heading', { name: 'Your own tools' }),
			})
			.getByRole('listitem')
			.filter({ hasText: text });

	await page.goto(url, { waitUntil: 'networkidle' });
	const quick = async (text) => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
		await page.keyboard.press('Enter');
	};

	await quick('Settings: Harnesses');
	await page.getByLabel('New folder', { exact: true }).fill('~/harnesses');
	await page.getByRole('button', { exact: true, name: 'Add' }).click();
	await page.getByRole('button', { name: 'Remove ~/harnesses' }).waitFor();
	await leaveSettings(page);
	await quick('Settings: Claude');
	await goToSetting(page, 'claude/access');

	await step(
		'what rules everywhere is told, and nothing was tested',
		async () => {
			await row('tickets').waitFor();
			await shot('1-everywhere');

			return (
				((await page.locator('[data-ok]').count()) > 0 &&
					'it was tested') ||
				((await row('database').count()) > 0 &&
					'one of a project is told')
			);
		},
	);

	await step('a harness tells what its project brings', async () => {
		const place = page.getByLabel('Where', { exact: true });
		const [, harness] = await place
			.locator('option')
			.evaluateAll((all) => all.map(({ value }) => value));

		await place.selectOption(harness);
		await row('database').waitFor();
		await row('Not approved').waitFor();

		return (
			(await page
				.getByRole('button', { name: 'Test database' })
				.isEnabled()) && 'one that is not approved can be started'
		);
	});

	await step('a server says how it answers when it is tested', async () => {
		await page.getByRole('button', { name: 'Test docs' }).click();
		await row('docs').getByText('Connected').waitFor();
		await page.getByRole('button', { name: 'Test tickets' }).click();
		await row('tickets').getByText('Needs authentication').waitFor();
		await shot('2-servers');
	});

	await step(
		'one is written, and what will be run is shown whole',
		async () => {
			await page.getByRole('button', { name: 'Add server' }).click();

			const dialog = page.getByRole('dialog', { name: 'Add server' });

			await dialog
				.getByLabel('Name', { exact: false })
				.first()
				.fill('mine');
			await dialog.getByLabel('Command', { exact: false }).fill('npx');
			await dialog
				.getByLabel('Arguments')
				.fill('-y\n@me/server\na folder');
			await dialog.getByText('npx -y @me/server "a folder"').waitFor();
			await dialog
				.getByRole('button', { name: 'Add', exact: true })
				.first()
				.click();
			await dialog
				.getByLabel('Name 1', { exact: true })
				.fill('API_TOKEN');
			await dialog
				.getByLabel('Value 1', { exact: true })
				.fill('not-shown');
			await dialog.getByText('Given: API_TOKEN').waitFor();
			await dialog
				.getByText('Written values are kept as plain text')
				.waitFor();
			await shot('3-form');

			const shown = await dialog.innerText();

			await dialog.locator('button[type="submit"]').click();
			await dialog.waitFor({ state: 'detached' });
			await row('mine').first().waitFor();

			return shown.includes('not-shown') && 'its value is shown';
		},
	);

	await step('it is removed once it is confirmed', async () => {
		await page
			.getByRole('button', { name: 'More actions for mine' })
			.click();
		await page.getByRole('menuitem', { name: 'Remove' }).click();
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: 'Remove' })
			.click();
		await page
			.getByRole('button', { name: 'Test mine' })
			.waitFor({ state: 'detached' });
	});

	await step('one that is pasted is only of Vektora', async () => {
		await page.getByRole('button', { name: 'Add server' }).click();

		const dialog = page.getByRole('dialog', { name: 'Add server' });

		await dialog.getByRole('radio', { name: 'Paste JSON' }).check();
		await dialog.getByLabel('Server JSON').fill('{ "mcpServers": ');
		await dialog.locator('button[type="submit"]').click();
		await dialog.getByText('The text is not valid JSON.').waitFor();
		await dialog
			.getByLabel('Server JSON')
			.fill(
				'{"mcpServers":{"local-docs":{"command":"node","args":["docs.mjs"]}}}',
			);
		await dialog.getByLabel('Where it is kept').selectOption('own');
		await dialog.locator('button[type="submit"]').click();
		await dialog.waitFor({ state: 'detached' });

		return (
			!(await page
				.getByRole('switch', {
					name: 'Give local-docs to this harness',
				})
				.isChecked()) && 'the harness on show was not given it'
		);
	});

	await step(
		'a rule that forbids leaves the others with no effect',
		async () => {
			await page.getByLabel('Rule type').selectOption('allow');
			await page.getByLabel('Rule', { exact: true }).fill('Bash');
			await page.getByText('This rule allows everything').waitFor();
			await page.getByLabel('Rule', { exact: true }).fill('rm -rf');

			if (
				await page.getByRole('button', { name: 'Add rule' }).isEnabled()
			)
				return 'a text that is no rule can be added';

			await page.getByLabel('Rule type').selectOption('deny');
			await page.getByLabel('Rule', { exact: true }).fill('Bash');
			await page.keyboard.press('Enter');
			await row('Bash(git status)')
				.getByText('No effect: another rule denies it')
				.waitFor();
			await page.getByLabel('Starting mode').selectOption('plan');
			await page.getByLabel('Rule type').scrollIntoViewIfNeeded();
			await shot('4-rules');
		},
	);

	await step(
		'what a project would take is shown before it is written',
		async () => {
			await page
				.getByRole('button', { name: 'Write to the project' })
				.click();

			const dialog = page.getByRole('dialog', {
				name: 'Write to the project',
			});

			await dialog.getByText('"defaultMode": "plan"').waitFor();
			await shot('5-write');
			await dialog.getByRole('button', { name: 'Cancel' }).click();
			await dialog.waitFor({ state: 'detached' });
		},
	);

	await step('nothing is wider than the settings', async () => {
		const wide = await page.evaluate(() =>
			[
				...document.querySelectorAll(
					'dialog[open] li, dialog[open] section',
				),
			]
				.filter((node) => node.scrollWidth > node.clientWidth + 1)
				.map((node) => node.textContent.slice(0, 40)),
		);

		return wide.length > 0 && wide.join(' | ');
	});

	if (problems.length > 0)
		results.push({
			name: `${theme}: the console is quiet`,
			ok: false,
			wrong: problems.slice(0, 3).join(' | '),
		});
	await page.close();
};

try {
	await Promise.all(['dark', 'light'].map(run));
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(JSON.stringify({ failed: failed.length, results }, null, 2));
process.exitCode = failed.length > 0 ? 1 : 0;
