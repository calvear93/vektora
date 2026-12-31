#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the colour of the
 * icons of the menus: always, only where the pointer is, or never, as the settings say;
 * and that it is read over the menu in light, dark, black and with more contrast.
 * The core is imitated.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/menus-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { checks } from './check.lib.mjs';
import {
	applySettings,
	goToSetting,
	leaveSettings,
	startTerminal,
} from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const settings = page.getByRole('dialog', { name: 'Settings' });
	const menu = page.getByRole('menu').last();

	/** The icons of the menu of a tab: their colour, and the one of their words. */
	const icons = async () => {
		await page.waitForTimeout(250);

		return menu.getByRole('menuitem').evaluateAll((items) => {
			const canvas = document.createElement('canvas');
			const brush = canvas.getContext('2d', { willReadFrequently: true });
			const rgb = (color) => {
				brush.fillStyle = color;
				brush.fillRect(0, 0, 1, 1);

				return [...brush.getImageData(0, 0, 1, 1).data.slice(0, 3)];
			};
			const light = (color) => {
				const [r, g, b] = rgb(color).map((part) => {
					const one = part / 255;

					return one <= 0.040_45
						? one / 12.92
						: ((one + 0.055) / 1.055) ** 2.4;
				});

				return 0.2126 * r + 0.7152 * g + 0.0722 * b;
			};
			const ground = getComputedStyle(
				document.documentElement,
			).getPropertyValue('--ui-color-popover');

			return items
				.map((item) => {
					const icon = item.querySelector('svg');

					if (!icon) return null;

					const { color } = getComputedStyle(icon);
					const pair = [light(color), light(ground)].sort(
						(one, other) => other - one,
					);

					return {
						color,
						contrast: (pair[0] + 0.05) / (pair[1] + 0.05),
						name: item.textContent,
						text: getComputedStyle(item).color,
						tone: icon.dataset.tone,
					};
				})
				.filter(Boolean);
		});
	};
	const open = async () => {
		await page.getByRole('tab').first().click({ button: 'right' });
		await menu.waitFor();
		// off the items: none is under the pointer
		await page.mouse.move(1200, 700);
	};
	const close = async () => {
		await page.keyboard.press('Escape');
		await menu.waitFor({ state: 'hidden' });
	};
	const choose = async (name) => {
		await page.keyboard.press('Control+,');
		await goToSetting(settings, 'appearance/window');
		await settings
			.getByRole('radiogroup', { name: 'Colour of the icons in menus' })
			.getByRole('radio', { name })
			.check({ force: true });
		await applySettings(page);
		await leaveSettings(page);
	};
	const coloured = (all) =>
		all.filter(({ color, text, tone }) => tone && color !== text);

	await startTerminal(page);

	await check('each kind of action has its colour', async () => {
		await open();

		const all = await icons();
		const tones = new Set(coloured(all).map(({ tone }) => tone));

		await shot('always');
		expect(tones.size >= 3, `only ${[...tones]}`);
		expect(
			all.some(({ tone }) => !tone),
			'every one has a colour: it says nothing then',
		);
		await close();
	});

	for (const [name, look] of [
		['light', { theme: 'light' }],
		['dark', { theme: 'dark' }],
		['black', { dark: 'black', theme: 'dark' }],
		['light, more contrast', { contrast: 'more', theme: 'light' }],
		['dark, more contrast', { contrast: 'more', theme: 'dark' }],
	])
		await check(`they are read over the menu: ${name}`, async () => {
			await page.evaluate((marks) => {
				Object.assign(document.documentElement.dataset, marks);
			}, look);
			await open();

			// with more contrast an icon is asked what a text is
			const least = look.contrast ? 4.5 : 3;
			const faint = coloured(await icons()).filter(
				({ contrast }) => contrast < least,
			);

			await shot(name.replaceAll(/\W+/gu, '-'));
			await close();
			await page.evaluate((marks) => {
				for (const mark of Object.keys(marks))
					if (mark !== 'theme')
						delete document.documentElement.dataset[mark];
			}, look);
			expect(faint.length === 0, JSON.stringify(faint));
		});

	await check('on hover, only the one under the pointer', async () => {
		await choose('On hover');
		await open();

		const all = await icons();
		const first = all.find(({ tone }) => tone);

		expect(
			coloured(all).length <= 1,
			`coloured: ${coloured(all).map(({ name }) => name)}`,
		);
		await menu
			.getByRole('menuitem', { exact: true, name: first.name })
			.or(menu.getByRole('menuitem').filter({ hasText: first.name }))
			.first()
			.hover();
		await shot('hover');
		expect(
			coloured(await icons()).some(({ name }) => name === first.name),
			`${first.name} has no colour under the pointer`,
		);
		await close();
	});

	await check('never, all are of their text', async () => {
		await choose('Never');
		await open();
		expect(coloured(await icons()).length === 0, 'some have a colour');
		await shot('never');
		await close();
	});
});
