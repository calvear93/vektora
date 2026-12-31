#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), how the explorer looks:
 * its usual look, every option of its settings, the packs of icons on a light and on a dark
 * page, and that the list keeps working with each. The core is imitated
 * (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/explorer-look-check.mjs [--shots <dir>]
 */
import { checks } from './check.lib.mjs';
import {
	applySettings,
	goToSetting,
	leaveSettings,
	quickOpen,
	showFiles,
	startTerminal,
} from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const settings = page.getByRole('dialog', { name: 'Settings' });
	const sample = page.locator('[data-explorer-sample]');
	const panel = page.locator('section[data-rows]');
	const row = panel.getByRole('treeitem').first();
	const openSettings = async () => {
		await quickOpen(page, 'Settings: Explorer');
		await goToSetting(page, 'files');
		await sample.waitFor();
	};
	const closeSettings = async () => {
		await leaveSettings(page);
	};
	const pick = async (name, value) => {
		await settings
			.getByRole('combobox', { exact: true, name })
			.selectOption(value);
		await applySettings(page);
	};
	const choose = async (group, name) => {
		await settings
			.getByRole('radiogroup', { exact: true, name: group })
			.getByRole('radio', { exact: true, name })
			.check({ force: true });
		await applySettings(page);
	};
	// the app follows the system: that is what is changed
	const setTheme = async (colorScheme) => {
		await page.emulateMedia({ colorScheme });
		await page
			.locator(`html[data-theme="${colorScheme}"]`)
			.waitFor({ state: 'attached' });
	};
	/** The images that did not load, and how many there are. */
	const images = (root) =>
		root.locator('img').evaluateAll(async (all) => {
			await Promise.all(
				all.map((one) => one.decode().catch(() => undefined)),
			);

			return {
				broken: all.filter((one) => !one.naturalWidth).length,
				count: all.length,
				packs: [...new Set(all.map((one) => one.dataset.pack))],
			};
		});

	await startTerminal(page);
	await showFiles(page);

	await check('it starts roomy, with badges and round rows', async () => {
		const box = await row.boundingBox();

		expect(Math.round(box.height) === 29, `rows of ${box.height}`);
		expect(
			(await panel.getAttribute('data-guides')) === 'hover' &&
				(await panel.getAttribute('data-selection')) === 'card',
			'it is not the usual look',
		);
		await shot('usual');
	});

	await openSettings();

	await check('each pack draws every file, on the dark and on the light', async () => {
		for (const pack of ['material', 'catppuccin', 'vscode']) {
			await pick('Icon pack', pack);
			await sample.locator(`img[data-pack="${pack}"]`).first().waitFor();

			for (const theme of ['dark', 'light']) {
				await setTheme(theme);
				await page.waitForTimeout(120);

				for (const root of [sample, panel]) {
					const { broken, count, packs } = await images(root);

					expect(
						count > 0 && broken === 0 && packs.includes(pack),
						`${pack}, ${theme}: ${broken} of ${count} (${packs})`,
					);
				}
				await shot(`pack-${pack}-${theme}`);
			}
		}
	});

	await check('every part can be chosen, and is seen at once', async () => {
		await pick('Icon pack', 'symbols');

		for (const [name, value] of [
			['Rounded', 'card'],
			['Edge to edge', 'full'],
		]) {
			await choose('Selected row', name);
			await page
				.locator(`section[data-selection="${value}"]`)
				.waitFor({ state: 'attached' });
		}
		for (const [name, height] of [
			['Compact', 22],
			['Normal', 24],
			['Roomy', 29],
		]) {
			await choose('Height of the rows', name);
			await page.waitForTimeout(150);
			// each row is under the one before: none over another, and no hole
			const tops = await panel
				.getByRole('treeitem')
				.evaluateAll((all) =>
					all.slice(0, 6).map((one) => {
						const { height, top } = one.getBoundingClientRect();

						return { height, top };
					}),
				);

			expect(
				tops.every(
					(one, index) =>
						Math.abs(one.height - height) < 0.6 &&
						(index === 0 ||
							Math.abs(one.top - tops[index - 1].top - height) <
								0.6),
				),
				`${name}: ${JSON.stringify(tops)}`,
			);
		}
		for (const [name, as] of [
			['Letter', 'letter'],
			['Icon', 'icon'],
			['Dot', 'dot'],
			['Badge', 'badge'],
		]) {
			await choose('Git status', name);
			await sample.locator(`[data-as="${as}"]`).first().waitFor();
		}
		for (const name of ['Triangle', 'Plus and minus', 'None', 'Angle'])
			await choose('Arrows', name);
		for (const [folders, art] of [
			['plain', 'svg[data-file-icon^="plain"]'],
			['color', 'svg[data-file-icon^="plain"]'],
			['pack', 'img'],
		]) {
			await pick('Folders', folders);
			await sample.locator(`[data-kind="dir"] ${art}`).first().waitFor();
		}
		await pick('Folders', 'none');
		expect(
			(await sample.locator('[data-kind="dir"] img').count()) === 0,
			'the folders still have their icon',
		);
		await pick('Folders', 'pack');
		await pick('Icon pack', 'none');
		expect(
			(await panel.locator('[role="treeitem"] img').count()) === 0,
			'the list still has icons',
		);
		await pick('Icon pack', 'symbols');
	});

	await check('a style sets every part, and one changed is of the person', async () => {
		const style = settings.getByRole('combobox', {
			exact: true,
			name: 'Style',
		});

		for (const name of ['classic', 'clear', 'soft', 'plain', 'vektora']) {
			await style.selectOption(name);
			await page.waitForTimeout(250);
			expect((await style.inputValue()) === name, `it is not ${name}`);
			await shot(`style-${name}`);
		}

		await choose('Git status', 'Dot');
		await page.waitForTimeout(100);
		expect((await style.inputValue()) === 'own', 'it is still a style');
		await style.selectOption('soft');
	});

	await closeSettings();

	await check('the list opens, closes and is walked with the look chosen', async () => {
		const folder = panel
			.locator('[role="treeitem"][data-kind="dir"][aria-expanded="false"]')
			.first();
		const path = await folder.getAttribute('data-path');
		const same = panel.locator(`[data-path="${path}"]`);

		await folder.click();
		await page
			.locator(`[data-path="${path}"][aria-expanded="true"]`)
			.waitFor();
		await panel.locator('[role="treeitem"] [data-last]').first().waitFor();
		await shot('soft-open');
		await setTheme('dark');
		await page.waitForTimeout(100);
		await shot('soft-open-dark');
		await same.focus();
		await page.keyboard.press('ArrowLeft');
		await page
			.locator(`[data-path="${path}"][aria-expanded="false"]`)
			.waitFor();
	});
});
