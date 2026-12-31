#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that what floats
 * over the page follows the transparency of the menus: the card of a tab, a tooltip,
 * the search, the switcher of tabs and a question; the settings are solid. And that asking for
 * less transparency makes all of them solid. The core is imitated.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/glass-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { checks } from './check.lib.mjs';
import { startTerminal } from './start.lib.mjs';

await checks(async ({ check, expect, page, shot }) => {
	const quiet = async () => {
		await page.mouse.move(700, 500);
		await page.waitForTimeout(350);
	};
	const escape = async () => {
		await page.keyboard.press('Escape');
		await quiet();
	};
	/** What floats: how it is brought up, what is looked at, and how it goes away. */
	const FLOATING = {
		'card of a tab': {
			open: () => page.locator('[data-tab-id]').first().hover(),
			seen: () => page.locator('[popover]:popover-open').last(),
			close: quiet,
		},
		tooltip: {
			open: () =>
				page
					.locator('aside[data-side="right"]')
					.getByRole('button', { name: 'Read harnesses again' })
					.hover(),
			seen: () => page.locator('[class*="bubble"]').last(),
			close: quiet,
		},
		search: {
			open: () => page.keyboard.press('Control+Shift+K'),
			seen: () =>
				page.locator('[class*="panel"]:has([role="combobox"])').last(),
			close: escape,
		},
		settings: {
			open: () => page.keyboard.press('Control+,'),
			seen: () => page.locator('dialog[open] [class*="window"]').last(),
			close: escape,
		},
		question: {
			open: () => page.keyboard.press('Control+Shift+W'),
			seen: () =>
				page.locator('[role="alertdialog"] [class*="panel"]').last(),
			close: escape,
		},
	};

	await startTerminal(page);
	await page.locator('.xterm-helper-textarea').first().focus();
	await page.keyboard.type('lines 60');
	await page.keyboard.press('Enter');
	await page.keyboard.type('work');
	await page.keyboard.press('Enter');
	await quiet();

	const look = async (theme, opacity, name) => {
		const { close, open, seen } = FLOATING[name];

		await page.evaluate(
			([theme, opacity]) => {
				const root = document.documentElement;

				root.dataset.theme = theme;
				root.style.setProperty('--ui-menu-opacity', opacity);
				root.style.setProperty(
					'--ui-menu-clear',
					String(1 - Number.parseFloat(opacity) / 100),
				);
			},
			[theme, opacity],
		);
		await open();
		await seen().waitFor();
		await page.waitForTimeout(450);
		// a material has its own light and grain; what is flat or solid by choice has none
		if (['card of a tab', 'question', 'search'].includes(name))
			expect(
				(await seen().evaluate(
					(node) => getComputedStyle(node).backgroundImage,
				)) !== 'none' ||
					(await page.evaluate(
						() => document.documentElement.dataset.material,
					)) === 'reduced',
				`the ${name} is a clear pane`,
			);

		const style = await seen().evaluate((node) => {
			const { backdropFilter, backgroundColor } = getComputedStyle(node);

			return {
				alpha: Number(
					/[/,]\s*([\d.]+)\)$/u.exec(
						backgroundColor.startsWith('rgb(')
							? ''
							: backgroundColor,
					)?.[1] ?? 1,
				),
				backdropFilter,
				backgroundColor,
			};
		});

		await shot(`${theme}-${name.replaceAll(' ', '-')}-${opacity}`);
		await close();

		return style;
	};

	await check(
		'what floats is there at once, and does not turn solid as it opens',
		async () => {
			await FLOATING['card of a tab'].open();
			await FLOATING['card of a tab'].seen().waitFor();

			// as it is written: a fade this short may be over before it is looked at
			const times = await FLOATING['card of a tab']
				.seen()
				.evaluate((node) => {
					const { animationDuration, animationName } =
						getComputedStyle(node);
					const names = animationName.split(', ');
					const all = animationDuration.split(', ');

					return names.map((name, at) => ({
						isFade: name.includes('appear'),
						time: Number.parseFloat(all[at % all.length]),
					}));
				});

			await quiet();
			expect(
				times.length === 2 &&
					times.some(({ isFade, time }) => isFade && time <= 0.08),
				`its way in: ${JSON.stringify(times)}`,
			);
		},
	);

	await check(
		'over a window of Mica, what floats has its ground from the first frame',
		async () => {
			const root = page.locator('html');

			await root.evaluate((node) => {
				node.dataset.backdrop = 'mica';
				globalThis.__late = [];

				const look = () => {
					const floats = document.querySelector(
						'[popover]:popover-open:not([data-leaving])',
					);

					if (floats)
						globalThis.__late.push(
							node.style.backgroundImage
								? ''
								: `${floats.className} ${floats
										.getAnimations()
										.map(
											({ animationName, playState }) =>
												`${animationName}:${playState}`,
										)
										.join()}`,
						);
					globalThis.__look = requestAnimationFrame(look);
				};

				look();
			});
			// it scrolls: the bar of its scroll shows as it opens, and is no movement of it
			await page
				.locator('footer, [class*="statusBar"]')
				.getByRole('button', { name: /main/iu })
				.first()
				.click();
			await page.locator('[popover]:popover-open').last().waitFor();
			await page.waitForTimeout(500);

			const late = await root.evaluate((node) => {
				cancelAnimationFrame(globalThis.__look);
				delete node.dataset.backdrop;

				return globalThis.__late;
			});

			await escape();
			// it is looked at before the page draws: the first one may not have it yet
			expect(
				late.length > 5 && late.filter(Boolean).length <= 2,
				`${late.filter(Boolean).length} of ${late.length} frames with none: ${late.map((one, at) => one && `${at} ${one}`).filter(Boolean).join(' | ')}`,
			);
		},
	);

	for (const name of Object.keys(FLOATING))
		await check(`the ${name} follows the setting`, async () => {
			for (const theme of ['light', 'dark'])
				for (const [opacity, alpha] of [
					['100%', 1],
					['72%', 0.72],
					['40%', 0.4],
				]) {
					const style = await look(theme, opacity, name);
					// large, and it scrolls: never as clear as the rest, nor blurred
					// it covers most of the page: it is always solid; a tooltip is flat
					const isSolid = name === 'settings' || name === 'tooltip';
					const least = isSolid ? 1 : alpha;

					expect(
						Math.abs(style.alpha - least) < 0.01 &&
							style.backdropFilter.includes('blur') !== isSolid,
						`${theme} at ${opacity}: ${JSON.stringify(style)}`,
					);
				}

			await page.evaluate(() => {
				document.documentElement.dataset.material = 'reduced';
			});

			const solid = await look('dark', '40%', name);

			await page.evaluate(() => {
				delete document.documentElement.dataset.material;
			});
			expect(
				solid.alpha === 1 && solid.backdropFilter === 'none',
				`with less transparency: ${JSON.stringify(solid)}`,
			);
		});
});
