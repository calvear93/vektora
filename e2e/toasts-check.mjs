#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the toasts and
 * the settings of the material of the window: a toast of each tone is a surface of
 * the theme at the bottom right, over the status bar, with an icon and a line of the
 * colour of its tone; and terminals let the material through, as much as is asked,
 * only in a window made of one. The core is imitated (src/app/ipc/ipc.browser.ts),
 * and `?backdrop=mica` shows the preview as such a window.
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/toasts-check.mjs [--shots <dir>]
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
	const quick = async (text) => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
		await page.keyboard.press('Enter');
	};
	const TONES = ['info', 'success', 'warning', 'danger'];
	const open = async (query = '') => {
		await page.goto(`${url}${query}`, { waitUntil: 'networkidle' });
		await page.evaluate(() => document.fonts.ready);
	};
	const toasts = () =>
		page.evaluate(() => {
			const region = document.querySelector(
				'[role="region"]:has([role="status"], [role="alert"])',
			);
			const bar = document.querySelector('footer');

			return {
				bar: bar?.getBoundingClientRect().top ?? null,
				height: innerHeight,
				items: [...(region?.children ?? [])].map((toast) => {
					const box = toast.getBoundingClientRect();
					const style = getComputedStyle(toast);
					const icon = toast.querySelector('svg');

					return {
						line: getComputedStyle(toast, '::before').content,
						background: style.backgroundColor,
						bottom: box.bottom,
						color: style.color,
						icon: icon ? getComputedStyle(icon).color : null,
						right: box.right,
						text: toast.textContent,
					};
				}),
				width: innerWidth,
			};
		});
	const settingsOf = async () => {
		await page
			.getByRole('button', { exact: true, name: 'Settings' })
			.click();

		const settings = page.getByRole('dialog', { name: 'Settings' });

		await settings.waitFor();
		await goToSetting(settings, 'appearance/window');

		return settings;
	};

	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await open();

	await check(
		'a toast of each tone is a quiet surface at the bottom right',
		async () => {
			await page.evaluate((tones) => {
				for (const tone of tones)
					globalThis.__vektoraToast(`A ${tone} notice`, {
						description: 'What happened, in a line.',
						duration: 0,
						tone,
					});
			}, TONES);
			await page.getByText('A danger notice').waitFor();
			await page.waitForTimeout(500);

			const seen = await toasts();

			await shot('01-toasts-light');
			expect(seen.items.length === 4, `${seen.items.length} toasts`);
			expect(seen.bar !== null, 'no status bar is found');

			for (const item of seen.items) {
				expect(
					seen.width - item.right < 40,
					`not at the right: ${item.right} of ${seen.width}`,
				);
				expect(
					item.bottom <= seen.bar && seen.height - item.bottom < 400,
					`not over the status bar: ${item.bottom} (bar at ${seen.bar})`,
				);
				expect(item.icon !== null, `no icon: ${item.text}`);
				expect(
					item.line === 'none' && item.icon !== item.color,
					`the icon is not of the tone: ${JSON.stringify(item)}`,
				);
			}

			// one surface for all, told apart by their accent only
			expect(
				new Set(seen.items.map(({ color }) => color)).size === 1,
				'the text takes the tone',
			);
			expect(
				new Set(seen.items.map(({ icon }) => icon)).size === 4,
				'the tones share an accent',
			);
			// the newest is the nearest to the edge
			expect(
				seen.items.at(-1).bottom > seen.items[0].bottom,
				'the newest is not at the bottom',
			);
		},
	);

	await check('they wear the theme of the app', async () => {
		const light = (await toasts()).items[0];

		await page.emulateMedia({ colorScheme: 'dark' });
		await page.waitForTimeout(400);

		const dark = (await toasts()).items[0];

		await shot('02-toasts-dark');
		await page.evaluate(() => {
			document.documentElement.dataset.dark = 'black';
		});
		await page.waitForTimeout(300);
		await shot('03-toasts-black');
		await page.evaluate(() => {
			delete document.documentElement.dataset.dark;
		});
		await page.emulateMedia({ colorScheme: 'light' });
		expect(
			light.background !== dark.background && light.color !== dark.color,
			`the same in both themes: ${light.background}`,
		);
	});

	await check(
		'over an open dialog, a toast is seen and answers',
		async () => {
			await open();

			const settings = await settingsOf();

			await page.evaluate(() => {
				globalThis.__vektoraToast('Saved over the dialog', {
					duration: 0,
					tone: 'success',
				});
			});

			const toast = page.getByRole('status').filter({
				hasText: 'Saved over the dialog',
			});

			await toast.waitFor();
			await page.waitForTimeout(500);
			await shot('04-toast-over-dialog');

			// what is at its middle is the toast, not the veil of the dialog
			const onTop = await toast.evaluate((node) => {
				const box = node.getBoundingClientRect();
				const there = document.elementFromPoint(
					box.left + box.width / 2,
					box.top + box.height / 2,
				);

				return node.contains(there);
			});

			expect(onTop, 'the dialog covers the toast');
			// a real press: under the veil, or in the inert page, it would not get there
			await toast
				.getByRole('button', { name: 'Close the notice' })
				.click();
			await toast.waitFor({ state: 'detached' });
			expect(await settings.isVisible(), 'the dialog closed with it');

			await page.evaluate(() => {
				globalThis.__vektoraToast('It stays when the dialog goes', {
					duration: 0,
				});
			});
			await page.getByText('It stays when the dialog goes').waitFor();
			await page.keyboard.press('Escape');
			await settings.waitFor({ state: 'detached' });
			await page.waitForTimeout(400);

			const kept = page.getByText('It stays when the dialog goes');

			expect(await kept.isVisible(), 'it left with the dialog');
			expect(
				await kept.evaluate((node) => !node.closest('dialog')),
				'it is still in a dialog',
			);
			await page
				.getByRole('button', { name: 'Close the notice' })
				.first()
				.click();
		},
	);

	await check('without a material, its settings wait for one', async () => {
		await open();

		const settings = await settingsOf();
		const also = settings.getByRole('switch', {
			name: 'Also in terminals and the workspace',
		});

		await also.scrollIntoViewIfNeeded();
		await shot('04-settings-opaque');
		expect(await also.isDisabled(), 'the switch can be turned on');
		expect(
			await settings
				.getByRole('slider', { exact: true, name: 'Transparency' })
				.isDisabled(),
			'the slider can be moved',
		);
	});

	await check(
		'in a window of a material, terminals let it through when asked',
		async () => {
			await open('/?backdrop=mica');
			await page.getByRole('button', { name: /^New terminal/u }).click();
			await page.getByRole('tab').first().waitFor();

			const ground = () =>
				page.evaluate(() => {
					const root = document.documentElement;
					// what is painted behind the text of the terminal, from it outwards
					const grounds = [];

					for (
						let element = document.querySelector('.xterm');
						element && element.id !== 'app';
						element = element.parentElement
					) {
						const { backgroundColor } = getComputedStyle(element);

						if (backgroundColor !== 'rgba(0, 0, 0, 0)')
							grounds.push(backgroundColor);
					}

					return {
						bars: root.style.getPropertyValue(
							'--app-backdrop-bars',
						),
						content: root.dataset.backdropContent ?? null,
						pane: grounds.join(' | '),
						screen: getComputedStyle(
							document.querySelector('.xterm-viewport') ??
								document.body,
						).backgroundColor,
					};
				});
			const before = await ground();

			expect(
				before.content === null,
				'terminals are see-through unasked',
			);
			expect(before.bars === '60%', `the bars cover ${before.bars}`);

			const settings = await settingsOf();
			const drawnByGpu = page.locator('.xterm-screen canvas');

			// ligatures are drawn by the GPU, that paints black under dimmed letters
			await goToSetting(settings, 'terminalFont/font');
			await settings
				.getByRole('switch', { name: 'Font ligatures' })
				.check();
			await applySettings(page);
			await drawnByGpu.first().waitFor({ state: 'attached' });
			await goToSetting(settings, 'appearance/window');

			await settings
				.getByRole('switch', {
					name: 'Also in terminals and the workspace',
				})
				.check();

			const slider = settings.getByRole('slider', {
				exact: true,
				name: 'Transparency',
			});

			await slider.focus();
			for (let step = 0; step < 4; step += 1)
				await page.keyboard.press('ArrowRight');
			await applySettings(page);
			await page.waitForTimeout(400);
			await shot('05-settings-material');

			const after = await ground();

			const kept = await page.evaluate(
				() => globalThis.__vektoraConfig().window,
			);

			expect(after.content === '', 'terminals are not marked');
			expect(
				(await drawnByGpu.count()) === 0,
				'the GPU still draws the terminal over the material',
			);
			// nothing of the terminal itself is painted over the ground of its pane
			expect(
				after.screen === 'rgba(0, 0, 0, 0)',
				`the terminal paints ${after.screen} under its text`,
			);
			expect(after.bars === '40%', `the bars cover ${after.bars}`);
			expect(
				kept.backdropContent === true &&
					kept.backdropTransparency === 60,
				`kept ${JSON.stringify(kept)}`,
			);
			expect(
				before.pane !== '' && !/color\(|rgba/u.test(before.pane),
				`the pane was see-through unasked: ${before.pane}`,
			);
			expect(
				after.pane !== before.pane && /color\(|rgba/u.test(after.pane),
				`the pane is as solid as before: ${after.pane}`,
			);
			await page.keyboard.press('Escape');
			await page.waitForTimeout(300);
			await shot('06-terminal-material');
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
