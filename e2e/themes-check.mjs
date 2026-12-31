#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the colour themes:
 * walked and chosen by command, one for the light and one for the dark in the settings,
 * taken from a file, edited, copied and deleted, and on the page before the app starts.
 * The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/themes-check.mjs [--shots <dir>]
 *
 * With pictures, `THEMES` says which themes are drawn, parted by commas.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applySettings } from './start.lib.mjs';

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

const PANEL = { height: 860, width: 1240 };

const results = [];
const problems = [];

const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

/** A page of its own, with what is done over and over in it. */
const open = async (name) => {
	const context = await browser.newContext({
		locale: 'en-US',
		viewport: PANEL,
	});
	const page = await context.newPage();
	const tabs = page.getByRole('tab');

	page.setDefaultTimeout(6000);
	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
	const start = async () => {
		await page.goto(url, { timeout: 30_000, waitUntil: 'networkidle' });
		await page.getByRole('button', { name: /^New terminal/u }).click();
		await tabs.first().waitFor();
	};
	const openSearch = async (text) => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
	};
	const quick = async (text) => {
		await openSearch(text);
		await page.keyboard.press('Enter');
		await page.getByRole('combobox').waitFor({ state: 'detached' });
	};
	const shot = async (step) => {
		if (shots)
			await page.screenshot({ path: join(shots, `${name}-${step}.png`) });
	};
	const check = async (what, run) => {
		try {
			await run();
			results.push({ name: `${name}: ${what}`, ok: true });
		} catch (error) {
			await shot('failed').catch(() => undefined);
			results.push({
				error: String(error).split('\n').slice(0, 6).join(' / '),
				name: `${name}: ${what}`,
				ok: false,
			});
		}
	};
	await start();

	return { check, openSearch, page, quick, shot, start };
};

/** A colour theme of VS Code, as one is published: with comments, and more than is used. */
const VSCODE = `{
	// a theme nobody has
	"name": "Clay",
	"type": "dark",
	"colors": {
		"editor.background": "#2a1f1a",
		"editor.foreground": "#f0e0d0",
		"sideBar.background": "#201713",
		"button.background": "#e07a3f",
		"terminal.ansiBlue": "#7fb0ff",
	},
	"tokenColors": [
		{ "scope": "keyword", "settings": { "foreground": "#ffb27a" } },
	],
}`;

const colours = (page) =>
	page.evaluate(() => {
		const style = getComputedStyle(document.documentElement);
		const probe = document.createElement('span');
		const of = (name) => {
			probe.style.color = `var(${name})`;

			return getComputedStyle(probe).color;
		};

		document.body.append(probe);

		const read = {
			ansi: style.getPropertyValue('--app-ansi-4').trim(),
			background: of('--ui-color-background'),
			page: of('--ui-color-page'),
			primary: of('--ui-color-primary'),
			theme: document.documentElement.dataset.theme,
			// what the terminal was told, not only the page
			terminal: getComputedStyle(
				document.querySelector(
					'.xterm-scrollable-element, .xterm-viewport',
				) ?? probe,
			).backgroundColor,
		};

		probe.remove();

		return read;
	});

const byCommand = async () => {
	const { check, openSearch, page, quick, shot, start } =
		await open('command');
	const list = page.getByRole('option');
	const themes = async () => {
		await openSearch('change the colour theme');
		await page.keyboard.press('Enter');
		await page
			.getByRole('option', { name: /Vektora/u })
			.first()
			.waitFor();
	};
	const before = await colours(page);

	await check('walking the list shows each theme on the app', async () => {
		await themes();
		await page.waitForTimeout(200);
		expect(
			JSON.stringify(await colours(page)) === JSON.stringify(before),
			'opening the list changed the app',
		);
		expect((await list.count()) >= 28, `only ${await list.count()} themes`);
		await page.getByRole('combobox', { name: 'Search' }).fill('dracula');
		await page.waitForFunction(
			() =>
				document.documentElement.dataset.theme === 'dark' &&
				getComputedStyle(document.documentElement)
					.getPropertyValue('--app-ansi-4')
					.trim() === '#bd93f9',
		);
		await shot('tried');
	});

	await check('Escape puts back the one there was', async () => {
		await page.keyboard.press('Escape');
		await page.waitForTimeout(300);

		const after = await colours(page);

		expect(
			JSON.stringify(after) === JSON.stringify(before),
			`${JSON.stringify(before)} is now ${JSON.stringify(after)}`,
		);
	});

	await check('chosen, it stays, and the terminal wears it', async () => {
		await themes();
		await page.getByRole('combobox', { name: 'Search' }).fill('dracula');
		await page.waitForTimeout(150);
		await page.keyboard.press('Enter');
		await page.waitForTimeout(400);

		const now = await colours(page);

		expect(now.background === 'rgb(40, 42, 54)', JSON.stringify(now));
		expect(now.theme === 'dark', 'the app did not go to the dark');
		await shot('chosen');
	});

	await check('it is found by its name, without its list', async () => {
		await quick('solarized light');
		await page.waitForTimeout(300);

		const now = await colours(page);

		expect(
			now.background === 'rgb(253, 246, 227)' && now.theme === 'light',
			JSON.stringify(now),
		);
	});

	await check('OLED is a pure black, and another one ends it', async () => {
		await quick('oled');
		await page.locator('html[data-dark="black"]').waitFor();
		await page.waitForTimeout(200);
		expect(
			(await colours(page)).background === 'rgb(0, 0, 0)',
			'it is not black',
		);
		await quick('nord');
		await page.waitForTimeout(200);
		expect(
			(await page.locator('html').getAttribute('data-dark')) === null,
			'the black stayed on',
		);
		expect(
			(await colours(page)).background === 'rgb(46, 52, 64)',
			'Nord is not on',
		);
	});

	await check('more contrast leaves the themes out', async () => {
		await page.evaluate(() => {
			document.documentElement.dataset.contrast = 'more';
		});
		expect(
			(await colours(page)).background !== 'rgb(46, 52, 64)',
			'the theme is still on',
		);
		await page.evaluate(() => {
			delete document.documentElement.dataset.contrast;
		});
	});

	await check('the first paint of the next run has it already', async () => {
		// before any script of the app: the page as it is first painted
		const context = page.context();
		const early = await context.newPage();

		await early.route(/\/src\/main\.tsx/u, (route) => route.abort());
		await early.goto(url, { waitUntil: 'domcontentloaded' });

		const sheet = await early.evaluate(
			() => document.getElementById('app-palette')?.textContent ?? '',
		);

		await early.close();
		expect(sheet.includes('#2e3440'), 'the sheet of Nord is not there');
		// the settings of this preview are lost with the page: the app's own again
		await start();
		await page.waitForFunction(
			() => document.documentElement.dataset.palette === undefined,
		);
	});
};

const settings = async () => {
	const { check, page, shot } = await open('settings');
	const gallery = (name) =>
		page.getByRole('radiogroup', { name: `Theme for the ${name}` });
	const dialog = page.getByRole('dialog', { name: 'Edit the theme' });
	const upload = (name, text) =>
		page.locator('input[type="file"][accept*=".json"]').setInputFiles({
			buffer: Buffer.from(text),
			mimeType: 'application/json',
			name,
		});

	await page.evaluate(() => localStorage.setItem('ui.theme', 'dark'));
	await page.getByRole('button', { exact: true, name: 'Settings' }).click();
	await page
		.getByRole('radiogroup', { name: 'Theme' })
		.or(page.getByRole('group', { name: 'Theme' }))
		.first()
		.getByText('Dark', { exact: true })
		.click();
	await page.getByRole('button', { name: 'Choose themes' }).click();

	const board = page.getByRole('dialog', { name: 'Colour themes' });
	const forThe = (name) =>
		board.getByRole('button', { name: `Theme for the ${name}` }).click();

	await gallery('dark').waitFor();

	const settings = page.getByRole('dialog', { name: 'Settings' });
	/** Back to the settings, where what was chosen is applied. */
	const apply = async () => {
		await page.keyboard.press('Escape');
		await board.waitFor({ state: 'detached' });
		await applySettings(page);
		await page.waitForTimeout(300);
	};
	const choose = async () => {
		await settings.getByRole('button', { name: 'Choose themes' }).click();
		await gallery('dark').or(gallery('light')).first().waitFor();
	};

	await check('a theme for the light and another for the dark', async () => {
		await gallery('dark').getByRole('radio', { name: 'Gruvbox' }).check();
		await forThe('light');
		await gallery('light').getByRole('radio', { name: 'GitHub' }).check();
		await shot('gallery');
		await board.getByText('seen once the settings are applied').waitFor();
		expect(
			(await colours(page)).background !== 'rgb(40, 40, 40)',
			'it is worn before it is applied',
		);
		await apply();
		expect(
			(await colours(page)).background === 'rgb(40, 40, 40)',
			JSON.stringify(await colours(page)),
		);
		await settings.getByText('Light', { exact: true }).first().click();
		await applySettings(page);
		await page.locator('html[data-theme="light"]').waitFor();
		// the agents of Claude follow: their theme starts from its light one, and
		// what the person writes is marked on a light ground
		await page.waitForFunction(
			() => globalThis.__vektoraClaudeTheme?.base === 'light',
		);
		expect(
			await page.evaluate(() => {
				const said =
					globalThis.__vektoraClaudeTheme.overrides
						.userMessageBackground;

				return Number.parseInt(said.slice(1, 3), 16) > 150;
			}),
			'what the person writes to Claude is dark on a light app',
		);
		await shot('gallery-light');
		await settings.getByText('Dark', { exact: true }).first().click();
		await applySettings(page);
		await page.locator('html[data-theme="dark"]').waitFor();
		await page.waitForFunction(
			() => globalThis.__vektoraClaudeTheme?.base === 'dark',
		);
		await choose();
		await forThe('dark');
		await board
			.getByRole('searchbox', { name: 'Search themes' })
			.fill('gruv');
		expect(
			(await gallery('dark').getByRole('radio').count()) === 1,
			'the search leaves others',
		);
		await board.getByRole('searchbox', { name: 'Search themes' }).fill('');
		expect(
			(await page.getByRole('button', { name: 'Delete' }).count()) === 0,
			'a theme of the app can be deleted',
		);
	});

	await check('a theme of VS Code is added and chosen', async () => {
		await upload('clay-color-theme.json', VSCODE);
		await gallery('dark')
			.getByRole('radio', { checked: true, name: 'Clay' })
			.waitFor();
		await apply();
		await choose();
		await forThe('dark');

		const now = await colours(page);

		expect(
			now.background === 'rgb(42, 31, 26)' &&
				now.primary === 'rgb(224, 122, 63)' &&
				now.ansi === '#7fb0ff',
			JSON.stringify(now),
		);
	});

	await check(
		'what is not a theme is told, and changes nothing',
		async () => {
			await upload(
				'notes.json',
				'{"colors":{"editor.background":"red"}}',
			);
			await page.getByText('notes.json is not a colour theme').waitFor();
			expect(
				(await colours(page)).background === 'rgb(42, 31, 26)',
				'the theme changed',
			);
			// the notice is over the dialogs now: closed, it is not over their buttons
			const notices = page.getByRole('button', {
				name: 'Close the notice',
			});

			while ((await notices.count()) > 0) {
				// it may leave by itself just as it is closed
				await notices
					.first()
					.click({ timeout: 1500 })
					.catch(() => undefined);
				await page.waitForTimeout(250);
			}
		},
	);

	await check(
		'a theme is edited on the app, and left as it was',
		async () => {
			await page
				.getByRole('button', { exact: true, name: 'Edit' })
				.click();
			await dialog.waitFor();
			await dialog.getByRole('button', { name: /^Background/u }).click();

			const code = page.getByRole('textbox', { name: /code|hex/iu });

			await code.fill('#102030');
			await code.press('Tab');
			await page.waitForFunction(() =>
				document
					.getElementById('app-palette')
					?.textContent.includes('--ui-color-background:#102030'),
			);
			await shot('editor');
			await page.keyboard.press('Escape');
			await page.waitForTimeout(150);
			if (await dialog.isVisible())
				await dialog.getByRole('button', { name: 'Cancel' }).click();
			await dialog.waitFor({ state: 'detached' });
			await page.waitForTimeout(200);
			expect(
				(await colours(page)).background === 'rgb(42, 31, 26)',
				'what was left without saving stayed',
			);
		},
	);

	await check('a copy is saved with its name, and deleted', async () => {
		await page
			.getByRole('button', { name: 'Duplicate and edit' })
			.last()
			.click();
		await dialog.waitFor();
		await dialog.getByRole('textbox', { name: 'Name' }).fill('Mine');
		await dialog.getByRole('button', { name: 'Save' }).click();
		await dialog.waitFor({ state: 'detached' });
		await gallery('dark')
			.getByRole('radio', { checked: true, name: 'Mine' })
			.waitFor();
		await page.getByRole('button', { exact: true, name: 'Delete' }).click();
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: 'Delete' })
			.click();
		await gallery('dark')
			.getByRole('radio', { checked: true, name: 'Vektora' })
			.waitFor();
		expect(
			(await gallery('dark')
				.getByRole('radio', { name: 'Mine' })
				.count()) === 0,
			'it is still there',
		);
	});

	await check(
		'closed, the settings it came from are there again',
		async () => {
			// the question of the delete is gone first: Escape is for the one on top
			await page.getByRole('alertdialog').waitFor({ state: 'detached' });
			await page.keyboard.press('Escape');
			await board.waitFor({ state: 'detached' });

			expect(await settings.isVisible(), 'the settings closed with it');

			// and the focus is back on what opened it
			const focused = await page.evaluate(
				() => document.activeElement?.textContent ?? '',
			);

			expect(
				focused.includes('Choose themes'),
				`the focus is on "${focused}"`,
			);
		},
	);
};

/** Each theme with tabs, a terminal and code, to look at. */
const pictures = async () => {
	if (!shots) return;

	const { page, quick, shot } = await open('all');

	await page.keyboard.press('Control+Shift+E');
	await page.waitForTimeout(400);
	await page.getByRole('treeitem', { name: /package\.json/u }).dblclick();
	await page.locator('.cm-content').waitFor();
	await quick('new command prompt').catch(() => undefined);

	for (const name of (process.env.THEMES ?? 'darcula,nord,one light').split(
		',',
	)) {
		await quick(name);
		await page.waitForTimeout(250);
		await shot(name.replaceAll(' ', '-'));
	}
};

try {
	await Promise.all([byCommand(), settings(), pictures()]);
} catch (error) {
	problems.push(
		`setup: ${String(error).split('\n').slice(0, 4).join(' / ')}`,
	);
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(JSON.stringify({ problems, results }, null, 2));
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
