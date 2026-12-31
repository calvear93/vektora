#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), how things are given
 * a look: the colour picker, the catalogue of icons and the one of avatars. The core is
 * imitated (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/look-check.mjs [--shots <dir>]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applySettings, goToSetting } from './start.lib.mjs';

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
		viewport: { height: 780, width: 1240 },
	});
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const settings = page.getByRole('dialog', { name: 'Settings' });
	const dialog = page.getByRole('dialog', { name: /^Configure / });
	const kept = async () => {
		await applySettings(page);

		return page.evaluate(() => globalThis.__vektoraConfig());
	};
	const field = (name) =>
		dialog.getByRole('button', { name: new RegExp(`^${name}: `, 'u') });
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
	await page.getByRole('button', { exact: true, name: 'Settings' }).click();
	await goToSetting(settings, 'agents');
	await settings
		.getByLabel('New folder', { exact: true })
		.fill('~/harnesses');
	await settings.getByRole('button', { exact: true, name: 'Add' }).click();
	await applySettings(page);
	await settings.getByRole('button', { name: 'Configure Reviews' }).click();
	await dialog.waitFor();
	await dialog.getByRole('tab', { name: 'Look' }).click();

	await check(
		'an avatar is the bot of a role, or another figure',
		async () => {
			// it is the way an agent is told until an icon is asked for
			await field('Icon').click();
			await shot('01-avatars');

			const panel = page.getByRole('dialog', { name: 'Icon' });

			const count = await panel
				.locator('[role="group"] [data-figure]')
				.count();

			expect(count === 171, `avatars: ${count}`);
			await panel.getByLabel('Search', { exact: true }).fill('clin');
			await panel.getByRole('button', { name: 'Clinical' }).click();
			await panel.getByLabel('Search', { exact: true }).fill('');
			await shot('02-avatar-bot');
			await theme('dark');
			await shot('02-avatar-bot-dark');
			await theme('light');
			await page.keyboard.press('Escape');
			await panel.waitFor({ state: 'hidden' });
			expect(await dialog.isVisible(), 'Escape closed the dialog too');
		},
	);

	await check('an icon is found in either language', async () => {
		await field('Icon').click();

		const panel = page.getByRole('dialog', { name: 'Icon' });

		await panel.locator('label', { hasText: /^Icon$/u }).click();
		await shot('03-icons');
		await panel.getByLabel('Search', { exact: true }).fill('jeringa');
		await panel.getByRole('button', { name: /^Syringe/u }).click();
		await panel.getByLabel('Search', { exact: true }).fill('zzz');
		await panel.getByText('Nothing matches.').waitFor();
		await page.keyboard.press('Escape');
		await panel.waitFor({ state: 'hidden' });
	});

	await check('there are many more, found in Spanish too', async () => {
		await field('Icon').click();

		const panel = page.getByRole('dialog', { name: 'Icon' });
		const search = panel.getByLabel('Search', { exact: true });
		const choices = panel.locator('[role="group"] button');
		const before = await choices.count();

		expect(before < 400, `all of them are drawn at once: ${before}`);
		await panel
			.locator('[role="group"]')
			.evaluate((list) => list.scrollTo(0, list.scrollHeight));
		await page.waitForFunction(
			(count) =>
				document.querySelectorAll(
					'[role="dialog"] [role="group"] button',
				).length > count,
			before,
		);
		await shot('03-icons-more');
		for (const [word, name] of [
			['basurero', 'Trash'],
			['pulmones', 'Lungs'],
			['guitarra', 'Guitar'],
		]) {
			await search.fill(word);
			await panel
				.getByRole('button', { exact: true, name })
				.locator('svg > *')
				.first()
				.waitFor({ state: 'attached' });
		}
		await search.fill('basur');
		await shot('03-icons-trash');
		// one beyond the kit is drawn where it was chosen
		await search.fill('pulmones');
		await panel.getByRole('button', { exact: true, name: 'Lungs' }).click();
		await page.keyboard.press('Escape');
		await panel.waitFor({ state: 'hidden' });
		await field('Icon')
			.locator('[data-icon="lungs"] path')
			.first()
			.waitFor({ state: 'attached' });
		await field('Icon').click();
		await search.fill('jeringa');
		await panel.getByRole('button', { name: /^Syringe/u }).click();
		await page.keyboard.press('Escape');
		await panel.waitFor({ state: 'hidden' });
	});

	await check('the arrows move among the icons', async () => {
		await field('Icon').click();

		const panel = page.getByRole('dialog', { name: 'Icon' });

		await panel.getByLabel('Category').selectOption('health');
		await panel.locator('[aria-pressed="true"]').focus();
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press('Enter');
		expect(
			(await panel
				.locator('[aria-pressed="true"]')
				.getAttribute('aria-label')) !== 'Syringe vaccine',
			'the arrow did not move',
		);
		await page.keyboard.press('ArrowLeft');
		await page.keyboard.press('Enter');
		await page.keyboard.press('Escape');
		await panel.waitFor({ state: 'hidden' });
	});

	await check('any colour is chosen by eye', async () => {
		await field('Color').click();

		const panel = page.getByRole('dialog', { name: 'Color' });
		const area = panel.getByRole('slider', {
			name: 'Saturation and brightness',
		});
		const box = await area.boundingBox();

		await page.mouse.move(box.x + 20, box.y + 20);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width + 30, box.y - 20, { steps: 5 });
		await page.mouse.up();

		const code = panel.getByLabel('Color code');

		expect(
			/^#[\da-f]{6}$/u.test(await code.inputValue()),
			`the code is ${await code.inputValue()}`,
		);
		await panel.getByRole('slider', { name: 'Hue' }).fill('120');
		expect(
			(await code.inputValue()) === '#00ff00',
			`the corner of green is ${await code.inputValue()}`,
		);
		await code.fill('#1f9e9a');
		await shot('04-color');
		await theme('dark');
		await shot('04-color-dark');
		await theme('light');
		await page.keyboard.press('Escape');
	});

	await check('what was chosen is kept', async () => {
		await shot('05-dialog');
		await dialog.getByRole('button', { name: 'Set as default' }).click();
		await page.waitForTimeout(200);
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'hidden' });

		const look = (await kept()).harnessOverrides[
			'~/harnesses/AI.Harness.Reviews'
		];

		expect(
			look.avatar === 'clinical' &&
				look.icon === 'syringe' &&
				look.color === '#1f9e9a',
			`it kept ${JSON.stringify(look)}`,
		);
	});

	await check('a tab takes any icon of the catalogue', async () => {
		await page.keyboard.press('Escape');
		await page.getByRole('button', { name: /^New terminal/u }).click();
		await page.locator('[data-tab-id]').first().click({ button: 'right' });
		await page.getByRole('menuitem', { exact: true, name: 'Icon' }).click();
		await page.getByRole('menuitem', { name: 'See all…' }).click();

		const pick = page.getByRole('dialog', { name: 'Choose an icon' });

		await pick.getByLabel('Search', { exact: true }).fill('diente');
		await pick.getByRole('button', { name: /^Tooth/u }).click();
		await shot('06-tab-icon');
		await pick.getByRole('button', { name: 'Use this icon' }).click();
		await pick.waitFor({ state: 'hidden' });
		await shot('07-tab');
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
