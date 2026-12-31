#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), how harnesses are
 * set up: a folder with none says so, a harness is given a name, an icon and a colour
 * from its gear, and the pinned ones go first, in the order the person drags them to,
 * in the panel, the menu of a new tab and the home view. The core is imitated
 * (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/harness-check.mjs [--shots <dir>]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applySettings, goToSetting, leaveSettings } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const url = process.env.VEKTORA_URL ?? 'http://localhost:1420/?tabs=side';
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
		viewport: { height: 780, width: 1240 },
	});
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const settings = page.getByRole('dialog', { name: 'Settings' });
	const kept = async () => {
		await applySettings(page);

		return page.evaluate(() => globalThis.__vektoraConfig());
	};
	const same = (one, other, message) =>
		expect(
			JSON.stringify(one) === JSON.stringify(other),
			`${message}: ${JSON.stringify(one)}`,
		);
	const category = async (name) => {
		if (!(await settings.isVisible()))
			await page
				.getByRole('button', { exact: true, name: 'Settings' })
				.click();
		await goToSetting(settings, name);
	};
	const closeSettings = async () => {
		await leaveSettings(page);
	};
	/** Drags with the pointer, in steps, as a hand does. */
	const drag = async (from, to, edge) => {
		const start = await from.boundingBox();
		const end = await to.boundingBox();
		const x = start.x + start.width / 2;

		await page.mouse.move(x, start.y + start.height / 2);
		await page.mouse.down();
		await page.mouse.move(x, end.y + end.height * edge, { steps: 12 });
		await page.mouse.up();
	};
	const theme = (name) =>
		page.evaluate((value) => {
			document.documentElement.dataset.theme = value;
		}, name);

	page.setDefaultTimeout(6000);
	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
	await page.goto(url, { waitUntil: 'networkidle' });
	await page.evaluate(() => document.fonts.ready);

	const add = async (path) => {
		await settings.getByLabel('New folder', { exact: true }).fill(path);
		await settings
			.getByRole('button', { exact: true, name: 'Add' })
			.click();
		await settings
			.getByRole('button', { name: `Remove ${path}` })
			.waitFor();
		// it is looked into once it is applied
		await applySettings(page);
	};
	const panel = page.getByRole('complementary', { name: 'Agents' });
	const cards = () =>
		panel
			.locator(
				'span:is([title*="AI.Harness."], [data-title*="AI.Harness."])',
			)
			.evaluateAll((all) => all.map((one) => one.textContent.trim()));
	const dialog = page.getByRole('dialog', { name: /^Configure / });
	const board = page.getByRole('dialog', { name: 'Agents' });

	await check('a folder with no harness says so', async () => {
		await category('agents');
		await add('~/empty');
		await settings.getByText('No harness here').waitFor();
		await shot('01-no-harness');
	});

	await check('a folder is a harness, or holds several', async () => {
		await add('~/harnesses');
		await add('~/AI.Harness.Solo');
		await settings.getByText('2 harnesses').waitFor();
		await settings
			.getByRole('button', { name: 'Configure AI.Harness.Solo' })
			.waitFor();
		await shot('02-folders');
		await theme('dark');
		await shot('02-folders-dark');
		await theme('light');
	});

	await check('the filter of a folder is behind its gear', async () => {
		await settings
			.getByRole('button', { exact: true, name: 'Configure ~/harnesses' })
			.click();

		const folder = page.getByRole('dialog', { name: 'Harness folder' });

		await folder.getByLabel(/Sub-folder filter/u).fill('AI.Harness.*');
		await shot('03-folder-dialog');
		await folder.getByRole('button', { name: 'Save' }).click();
		await folder.waitFor({ state: 'hidden' });
		same(
			(await kept()).harnessRoots[1],
			{ path: '~/harnesses', pattern: 'AI.Harness.*' },
			'the folder was kept as',
		);
	});

	await check('the gear of a harness changes how it is shown', async () => {
		await settings
			.getByRole('button', { name: 'Configure AI.Harness.Solo' })
			.click();
		await dialog.getByRole('tab', { name: 'Look' }).click();
		await dialog.getByLabel(/^Name/u).fill('Architect');
		await dialog.getByRole('button', { name: /^Icon: / }).click();
		// it opens on what tells it now, its avatar
		await page
			.getByRole('dialog', { name: 'Icon' })
			.locator('label', { hasText: /^Icon$/u })
			.click();
		// there are too many to draw them all: it is looked for
		await page
			.getByRole('dialog', { name: 'Icon' })
			.getByPlaceholder('Search')
			.fill('star');
		await dialog.getByRole('button', { exact: true, name: 'Star' }).click();
		await page.keyboard.press('Escape');
		await dialog.getByRole('button', { name: /^Color: / }).click();
		await dialog
			.getByRole('button', { exact: true, name: 'Purple' })
			.click();
		await page.keyboard.press('Escape');
		await shot('04-harness-dialog');
		await dialog.getByRole('button', { name: 'Set as default' }).click();
		await page.waitForTimeout(200);
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'hidden' });
		await settings.getByText('Architect', { exact: true }).waitFor();
		// only what changed is kept: its description goes on being its own
		same(
			(await kept()).harnessOverrides,
			{
				'~/AI.Harness.Solo': {
					color: 'purple',
					icon: 'star',
					mark: 'icon',
					name: 'Architect',
				},
			},
			'it kept',
		);
	});

	await check(
		'the pinned go first, in the order they are given',
		async () => {
			await settings.getByRole('button', { name: 'Pin Reviews' }).click();
			await settings
				.getByRole('button', { name: 'Pin Architect' })
				.click();
			await closeSettings();
			// its button would close the panel, when it is open
			if (!(await panel.isVisible())) {
				await page
					.getByRole('button', { exact: true, name: 'Agents' })
					.click();
				// it slides in: what is dragged has to be where it is seen
				await page.waitForTimeout(500);
			}
			await panel.getByText('Architect', { exact: true }).waitFor();
			same(
				await cards(),
				['Reviews', 'Architect', 'Incidents'],
				'the panel lists',
			);
			await shot('05-panel');

			const title = (name) =>
				panel.locator(
					`span:is([title*="${name}"], [data-title*="${name}"])`,
				);

			await drag(title('Solo'), title('Reviews'), 0.1);
			same(
				await cards(),
				['Architect', 'Reviews', 'Incidents'],
				'after dragging, the panel lists',
			);
			same(
				(await kept()).pinnedHarnesses,
				['~/AI.Harness.Solo', '~/harnesses/AI.Harness.Reviews'],
				'the pins kept are',
			);
		},
	);

	await check('a pinned one also moves from its menu', async () => {
		await panel
			.locator('span:is([title*="Solo"], [data-title*="Solo"])')
			.click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Move down' }).click();
		same(
			await cards(),
			['Reviews', 'Architect', 'Incidents'],
			'the panel lists',
		);
	});

	await check(
		'the home view and the menu follow the same order',
		async () => {
			const home = page.getByRole('region', {
				exact: true,
				name: 'Agents',
			});
			const listed = await home
				.locator(
					'button:is([title*="AI.Harness."], [data-title*="AI.Harness."])',
				)
				.allTextContents();

			expect(
				['Reviews', 'Architect', 'Incidents'].every((name, at) =>
					listed[at].startsWith(name),
				),
				`the home view lists ${JSON.stringify(listed)}`,
			);
			await shot('06-home');
			await page
				.getByRole('button', { name: 'Choose what to open' })
				.click();
			same(
				(await page.getByRole('menuitem').allTextContents()).slice(-3),
				['Reviews', 'Architect', 'Incidents'],
				'the menu lists',
			);
			await shot('07-menu');
			await page.keyboard.press('Escape');
		},
	);

	await check('the one used last goes after the pinned', async () => {
		await panel
			.locator('li')
			.filter({
				has: page.locator(
					'span:is([title*="Solo"], [data-title*="Solo"])',
				),
			})
			.getByRole('button', { exact: true, name: 'Start Architect' })
			.click();

		const tab = page.locator('[data-tab-id]').first();

		await tab.waitFor();
		expect(
			(await tab.getAttribute('data-color')) === 'purple',
			'the tab of its agent has not its colour',
		);
		await shot('08-agent');
		// pinned no more, it goes before the one that was never used
		await panel.getByRole('button', { name: 'Pin Architect' }).click();
		same(
			await cards(),
			['Reviews', 'Architect', 'Incidents'],
			'the panel lists',
		);
	});

	await check('a harness goes back to what it says of itself', async () => {
		await panel.getByRole('button', { name: /^Architect/u }).click();
		await board
			.getByRole('button', { name: 'Configure Architect' })
			.click();
		await dialog.getByRole('tab', { name: 'Look' }).click();
		await dialog
			.getByRole('button', { name: 'Back to what the harness says' })
			.click();
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'hidden' });
		await board.getByRole('heading', { name: 'AI.Harness.Solo' }).waitFor();
		await shot('09-window');
		await page.keyboard.press('Escape');
		await board.waitFor({ state: 'hidden' });
		await panel
			.locator('span:is([title*="Solo"], [data-title*="Solo"])')
			.getByText('AI.Harness.Solo', { exact: true })
			.waitFor();
		same((await kept()).harnessOverrides, {}, 'it still keeps');
	});

	await check('a new agent is not made inside a harness', async () => {
		await panel.getByRole('button', { exact: true, name: 'New' }).click();
		await board.getByRole('button', { name: 'Create a harness' }).click();

		const options = await page
			.locator('select[name="root"] option')
			.allTextContents();

		expect(
			!options.some((option) => option.includes('Solo')) &&
				options.some((option) => option.includes('~/harnesses')),
			`it offers ${JSON.stringify(options)}`,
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
