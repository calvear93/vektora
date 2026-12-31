#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), how the tab of a
 * terminal where the person opened Claude looks: as it did, with the sign of what it is
 * at, until its menu or the settings ask for an avatar, which is one of the choices of
 * its icon: one that was chosen stays without Claude, at rest; the avatar in a tab has no tool beside it, only the sign; and the drawing of each sign reads on its colour.
 * The core is imitated.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/tab-claude-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { checks } from './check.lib.mjs';
import { leaveSettings, quickOpen, startTerminal } from './start.lib.mjs';

/** The contrast of two colours, as WCAG counts it. */
const contrast = (one, other) => {
	const light = (color) => {
		const [r, g, b] = color
			.match(/[\d.]+/gu)
			.map(Number)
			.map((part) => part / 255)
			.map((part) =>
				part <= 0.040_45
					? part / 12.92
					: ((part + 0.055) / 1.055) ** 2.4,
			);

		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const [low, high] = [light(one), light(other)].toSorted((a, b) => a - b);

	return (high + 0.05) / (low + 0.05);
};

await checks(async ({ check, expect, page, shot }) => {
	const tab = page.locator('[data-tab-id]').first();
	const avatar = tab.locator('[data-mood]');
	const sign = tab.locator('[role="img"][data-sign]');
	const say = async (words) => {
		await page.locator('.xterm-helper-textarea').first().focus();
		await page.keyboard.type(words);
		await page.keyboard.press('Enter');
	};
	/** Opens the choices of its icon, on the mode it is asked for. */
	const choices = async (mode) => {
		await tab.getByRole('tab').click({ button: 'right' });
		await page.getByRole('menuitem', { exact: true, name: 'Icon' }).click();
		await page
			.getByRole('menuitemradio', { exact: true, name: mode })
			.click();
	};
	const choose = (name) =>
		page.getByRole('menuitemcheckbox', { exact: true, name }).click();
	const figure = () => avatar.getAttribute('data-figure');

	await startTerminal(page);
	await say('title claude');
	await say('title ⠐ Reading');

	await check(
		'by itself it keeps its look, and says what it is at',
		async () => {
			await tab.locator('[data-sign="working"][role="img"]').waitFor();
			expect(
				(await avatar.count()) === 0,
				'it has the avatar of an agent',
			);
			await shot('01-plain');
		},
	);

	await check(
		'its menu gives it an avatar, and an icon takes it',
		async () => {
			await choices('Icon');
			await shot('02-menu-icon');
			await page.keyboard.press('Escape');
			await page.keyboard.press('Escape');
			await choices('Avatar');
			await shot('03-menu-avatar');
			await choose('Fox');
			await avatar.waitFor();
			await sign.waitFor();
			expect((await figure()) === 'fox', `it is a ${await figure()}`);
			await shot('04-avatar');
			await choices('Icon');
			await choose('star');
			await avatar.waitFor({ state: 'detached' });
		},
	);

	await check('its dialog has every avatar, by family', async () => {
		await choices('Avatar');
		await page.getByRole('menuitem', { name: 'See all…' }).click();

		const dialog = page.getByRole('dialog', { name: 'Choose an avatar' });
		const found = dialog.locator('[data-figure]');

		await dialog.waitFor();
		expect(
			(await found.count()) === 171,
			`it has ${await found.count()} avatars`,
		);
		await shot('05-dialog');
		await dialog.getByLabel('Search', { exact: true }).fill('animals');
		expect(
			(await found.count()) === 28,
			`it found ${await found.count()} animals`,
		);
		await dialog.getByRole('button', { exact: true, name: 'Owl' }).click();
		await dialog.getByRole('button', { name: 'Use this avatar' }).click();
		await dialog.waitFor({ state: 'hidden' });
		await avatar.waitFor();
		expect((await figure()) === 'owl', `it is a ${await figure()}`);
	});

	await check(
		'without Claude the chosen avatar rests, and the automatic one goes',
		async () => {
			await say('title pwsh');
			await sign.waitFor({ state: 'detached' });
			expect((await figure()) === 'owl', `it is a ${await figure()}`);
			await shot('06-closed');
			await say('title claude');
			await say('title ⠐ Reading');
			await avatar.waitFor();
			await choices('Avatar');
			await choose('Default');
			await avatar.waitFor({ state: 'detached' });
		},
	);

	await check(
		'the settings give it to all, and a tab with an icon has none',
		async () => {
			await quickOpen(page, 'Agent picture where you open Claude');

			const settings = page.getByRole('dialog', { name: 'Settings' });

			await settings
				.getByRole('switch', {
					name: 'Agent picture where you open Claude',
				})
				.click();
			await leaveSettings(page);
			await avatar.waitFor();
			await choices('Icon');
			await choose('terminal');
			await avatar.waitFor({ state: 'detached' });
			await choices('Icon');
			await choose('Default');
			await avatar.waitFor();
		},
	);

	await check('in a tab the avatar has no tool beside it', async () => {
		const seen = await avatar.evaluate((one) => {
			const shown = {};

			for (const gesture of [
				'read',
				'write',
				'run',
				'search',
				'think',
				'code',
				'test',
				'git',
				'web',
				'lead',
			]) {
				one.dataset.mood = 'working';
				one.dataset.gesture = gesture;
				shown[gesture] = [
					...one.querySelectorAll('[class*="prop"]'),
				].filter(
					(prop) => getComputedStyle(prop).display !== 'none',
				).length;
			}

			return {
				props: one.querySelectorAll('[class*="prop"]').length,
				shown,
			};
		});

		expect(seen.props === 10, `it has ${seen.props} tools to look at`);
		expect(
			Object.values(seen.shown).every((count) => count === 0),
			`it shows ${JSON.stringify(seen.shown)}`,
		);
	});

	for (const theme of ['light', 'dark'])
		await check(`every sign reads on its colour: ${theme}`, async () => {
			const all = await sign.evaluate((one, theme) => {
				document.documentElement.dataset.theme = theme;

				return [
					'working',
					'question',
					'permission',
					'done',
					'error',
					'ended',
				].map((name) => {
					const copy = one.cloneNode(true);

					copy.dataset.sign = name;
					one.parentElement.append(copy);

					const { backgroundColor, color } = getComputedStyle(copy);

					copy.remove();

					return { backgroundColor, color, name };
				});
			}, theme);

			for (const { backgroundColor, color, name } of all)
				expect(
					contrast(backgroundColor, color) >= 4.5,
					`${name}: ${contrast(backgroundColor, color).toFixed(2)}`,
				);
		});
});
