/**
 * Checks, over the mocked core, the window of a route and of an agent: it opens from the
 * menu of the tab, what is changed is of that tab alone until it is set as the default,
 * and nothing is asked for when the settings keep it by themselves.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/tab-config-check.mjs [--shots <dir>]
 */

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applySettings, leaveSettings, quickOpen, startAgent } from './start.lib.mjs';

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
		viewport: { height: 820, width: 1240 },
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
	const kept = () =>
		page.evaluate(() => {
			const { agents, folderLooks, harnessOverrides } =
				globalThis.__vektoraConfig();

			return {
				folderLooks,
				harnessOverrides,
				modes: Object.values(agents.access).map(({ mode }) => mode),
				starts: Object.values(agents.starts),
				startWith: agents.startWith,
			};
		});
	const theme = (name) =>
		page.evaluate((value) => {
			document.documentElement.dataset.theme = value;
		}, name);
	const dialog = page.getByRole('dialog', { name: /^Configure / });
	const setDefault = dialog.getByRole('button', { name: 'Set as default' });
	const part = (name) => dialog.getByRole('tab', { name }).click();
	const open = async (tab, entry) => {
		await tab.click({ button: 'right' });
		await page.getByRole('menuitem', { name: entry }).click();
		await dialog.waitFor();
		await page.waitForTimeout(300);
	};
	const close = async () => {
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'hidden' });
	};

	page.setDefaultTimeout(6000);
	page.on('console', (message) => {
		if (message.type() === 'error')
			problems.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await page.goto(origin, { timeout: 30_000, waitUntil: 'networkidle' });
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await page.locator('.xterm').first().waitFor();
	await page.waitForTimeout(600);

	const route = page.getByRole('tab').first();
	// what is behind the window has no role while it is open
	const strip = page.locator('[data-tab-id]').first();
	const isApi = () =>
		strip.evaluate((tab) => tab.outerHTML.includes('Api'));
	const isPink = async () =>
		(await strip.getAttribute('data-color')) === 'pink';

	// its shell says where it is a moment after it opens
	await page.waitForTimeout(1500);

	await check('the menu of a tab has the window first', async () => {
		await route.click({ button: 'right' });
		await page.waitForTimeout(300);
		await shot('01-menu');
		expect(
			(await page.getByRole('menuitem').first().textContent()).includes(
				'Configure this route',
			),
			'it is not the first one',
		);
		await page.keyboard.press('Escape');
	});

	await check('what is changed is of the tab until it is kept', async () => {
		await open(route, 'Configure this route');
		await shot('02-route');
		await theme('dark');
		await page.waitForTimeout(500);
		await shot('02-route-dark');
		await theme('light');

		// with little room it is all still there, and nothing goes off its edge
		await page.setViewportSize({ height: 600, width: 560 });
		await page.waitForTimeout(300);
		await shot('02-route-narrow');

		const wide = await dialog.evaluate(
			({ clientWidth, scrollWidth }) => scrollWidth - clientWidth,
		);

		expect(wide <= 1, `it is ${wide}px too wide`);
		expect(
			await setDefault.evaluate(
				(button) =>
					button.getBoundingClientRect().bottom <= innerHeight,
			),
			'its button is out of sight',
		);
		await page.setViewportSize({ height: 820, width: 1240 });
		expect(await setDefault.isDisabled(), 'there is something to keep');
		await dialog.getByLabel('Model').selectOption('sonnet');
		await part('Look');
		await dialog.getByLabel(/^Name/u).fill('Api');
		await dialog.getByRole('button', { name: /^Color: / }).click();
		await page.getByRole('button', { exact: true, name: 'Pink' }).click();
		await page.keyboard.press('Escape');
		await shot('03-route-changed');
		expect(
			(await isApi()) &&
				(await isPink()),
			'the tab does not show it',
		);
		same((await kept()).folderLooks, [], 'the looks');
		same((await kept()).starts, [], 'the starts');
	});

	await check('it is taken back, one by one', async () => {
		await dialog.getByRole('button', { name: /^Back to/u }).first().click();
		expect(
			!(await isApi()) &&
				(await isPink()),
			'more or less than the name came back',
		);
		await dialog.getByLabel(/^Name/u).fill('Api');
	});

	await check('set as the default, the next ones have it', async () => {
		await setDefault.click();
		await page.getByText(/Api opens like this/u).waitFor();
		expect(await setDefault.isDisabled(), 'it is still to be kept');

		const now = await kept();

		same(now.starts.map(({ model }) => model), ['sonnet'], 'the starts');
		same(
			now.folderLooks.map(({ color, name }) => [name, color]),
			[['Api', 'pink']],
			'the looks',
		);
		same(now.startWith, {}, 'what every agent starts with');
		await part('When opened');
		await shot('04-route-open');
		await part('Claude');
		await dialog.getByText('Default of this route').waitFor();
		await shot('05-route-kept');
		await close();
	});

	await startAgent(page);

	const agent = page.getByRole('tab', { name: /Incidents/u }).first();
	const bar = page.locator('[data-agent-bar]:visible');

	await check('the bar of an agent says it is of that one', async () => {
		await bar.getByRole('button', { name: /^Session/u }).click();
		await page.getByText('Only this agent changes.').waitFor();
		await page.waitForTimeout(250);
		await shot('06-bar');
		await page
			.getByRole('group', { name: 'Model' })
			.getByRole('button', { name: 'Opus' })
			.click();
		same((await kept()).starts.length, 1, 'kept without asking');
		await page
			.getByRole('button', { exact: true, name: 'Set as default' })
			.click();
		await page.getByText(/opens like this/u).last().waitFor();
		same(
			(await kept()).starts.map(({ model }) => model),
			['sonnet', 'opus'],
			'the starts',
		);
		await page.keyboard.press('Escape');
	});

	await check('an agent has the same window, with what is its own', async () => {
		await open(agent, 'Configure this agent');
		await shot('07-agent');
		same(
			await dialog.getByLabel('Model').inputValue(),
			'opus',
			'the model',
		);
		await dialog.getByLabel('Enters in mode').selectOption('plan');
		await part('Shortcuts');
		await shot('08-agent-shortcuts');
		await part('Look');
		await dialog.getByLabel(/^Name/u).fill('On call');
		await dialog.getByLabel(/^What it does/u).fill('Answers at night');
		await shot('09-agent-look');
		await setDefault.click();
		await page.getByText(/On call opens like this/u).waitFor();

		const now = await kept();

		same(now.modes, ['plan'], 'the modes');
		same(
			Object.values(now.harnessOverrides).map(
				({ description, name }) => [name, description],
			),
			[['On call', 'Answers at night']],
			'the harness',
		);
		await dialog
			.getByRole('button', { name: 'Back to what the harness says' })
			.click();
		await dialog
			.getByRole('heading', { name: /On call/u })
			.waitFor({ state: 'hidden' });
		await page.waitForTimeout(200);
		same((await kept()).harnessOverrides, {}, 'the harness');
		await close();
	});

	await check('kept by itself, there is nothing to ask for', async () => {
		await quickOpen(page, 'Save the settings of tabs');

		const settings = page.getByRole('dialog', { name: 'Settings' });

		await settings
			.getByRole('switch', { name: /Save the settings of tabs/u })
			.check({ force: true });
		await applySettings(page);
		await shot('10-settings');
		await leaveSettings(page);
		await open(page.getByRole('tab').first(), 'Configure this route');
		expect((await setDefault.count()) === 0, 'it has the button');
		await dialog.getByLabel('Model').selectOption('haiku');
		await dialog.getByLabel('Reasoning').selectOption('low');
		await shot('11-by-itself');
		await part('Look');
		// left without going out of the field
		await dialog.getByLabel(/^Name/u).fill('Api two');
		await close();
		await page.waitForTimeout(300);

		const now = await kept();

		same(
			now.starts.map(({ effort, model }) => [model, effort]).sort(),
			[
				['haiku', 'low'],
				['opus', 'medium'],
			],
			'the starts',
		);
		same(now.folderLooks.map(({ name }) => name), ['Api two'], 'the looks');
	});
} finally {
	await browser.close();
}

for (const { error, name, ok } of results)
	console.log(`${ok ? '✓' : '✗'} ${name}${error ? `\n    ${error}` : ''}`);

process.exit(results.every(({ ok }) => ok) ? 0 : 1);
