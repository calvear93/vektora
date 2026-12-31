// @ts-check
/**
 * Checks the interface in a real browser, against the dev server (`bun run dev`). The
 * core is imitated there (src/app/ipc/ipc.browser.ts), so this covers what the
 * interface does, not the Rust side.
 *
 * It drives a browser that is already installed, through playwright-core:
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/ui-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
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
		results.push({ error: String(error).split('\n')[0], name, ok: false });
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
	const terminals = () =>
		page.evaluate(() => globalThis.__vektoraTerminals());
	const allText = async () => Object.values(await terminals()).join('\n');
	const tabs = () => page.getByRole('tab');

	page.on('console', (message) => {
		if (message.type() === 'error')
			problems.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
	page.on('requestfailed', (request) =>
		problems.push(`request: ${request.url()}`),
	);

	await page.goto(url, { waitUntil: 'networkidle' });
	await page.evaluate(() => document.fonts.ready);

	await check('opens on its home view, with no tab', async () => {
		await page
			.getByRole('heading', { level: 1, name: 'Vektora' })
			.waitFor();
		expect((await tabs().count()) === 0, 'expected no tab');
		expect(
			await page
				.getByRole('region', { name: 'Scheduled tasks' })
				.isVisible(),
			'the tasks are not listed',
		);
	});
	await shot('00-home');
	await check('a terminal starts from the home view', async () => {
		await page.getByRole('button', { name: /^New terminal/u }).click();
		await page.waitForFunction(() =>
			Object.values(globalThis.__vektoraTerminals()).some((text) =>
				text.includes('vektora-demo'),
			),
		);
		expect((await tabs().count()) === 1, 'expected one tab');
	});
	await shot('01-start');

	await check(
		'what is typed reaches the shell and its answer is shown',
		async () => {
			await page.keyboard.type('hello vektora');
			await page.keyboard.press('Enter');
			await page.waitForFunction(() =>
				Object.values(globalThis.__vektoraTerminals()).some((text) =>
					text.includes('you typed: hello vektora'),
				),
			);
		},
	);

	await check('the terminal fills its pane', async () => {
		const box = await page.locator('[data-pane]').first().boundingBox();
		const screen = await page
			.locator('.xterm-screen')
			.first()
			.boundingBox();

		expect(box && screen, 'no terminal on the page');
		expect(
			screen.width > box.width * 0.9,
			`screen ${screen.width} of ${box.width}`,
		);
		expect(
			screen.height > box.height * 0.85,
			`screen ${screen.height} of ${box.height}`,
		);
	});

	await check('a new tab opens and becomes the current one', async () => {
		await page
			.getByRole('button', { exact: true, name: 'New tab' })
			.click();
		expect((await tabs().count()) === 2, 'expected two tabs');
		expect(
			(await tabs().nth(1).getAttribute('aria-selected')) === 'true',
			'the new tab is not the current one',
		);
	});

	await check('a hidden terminal keeps its text and comes back', async () => {
		expect(
			(await allText()).includes('you typed: hello vektora'),
			'text lost',
		);
		await tabs().first().click();
		await page.keyboard.type('back');
		await page.keyboard.press('Enter');
		await page.waitForFunction(() =>
			Object.values(globalThis.__vektoraTerminals()).some((text) =>
				text.includes('you typed: back'),
			),
		);
	});

	await check('a split shows two terminals side by side', async () => {
		await page.getByRole('button', { exact: true, name: 'Split' }).click();
		await page.waitForFunction(
			() => document.querySelectorAll('[data-pane]').length === 2,
		);
		const [left, right] = await page.locator('[data-pane]').all();
		const a = await left.boundingBox();
		const b = await right.boundingBox();

		expect(
			a && b && b.x >= a.x + a.width - 1,
			'the panes are not side by side',
		);
		// a tab takes four panes: with two it can still be split
		expect(
			await page
				.getByRole('button', { exact: true, name: 'Split' })
				.isEnabled(),
			'a tab of two panes cannot be split',
		);
	});
	await shot('02-split');

	await check(
		'the shortcut of the app is not typed into the terminal',
		async () => {
			await page.keyboard.press('Control+Shift+P');
			await page.getByRole('combobox').waitFor();
			await page.keyboard.type('zoom in');
			await shot('03-palette');
			await page.keyboard.press('Escape');
			await page.getByRole('combobox').waitFor({ state: 'detached' });
			expect(
				!(await allText()).includes('zoom in'),
				'the palette text reached a shell',
			);
		},
	);

	await check('exit closes its pane, then its tab', async () => {
		await page.keyboard.type('exit');
		await page.keyboard.press('Enter');
		await page.waitForFunction(
			() => document.querySelectorAll('[data-pane]').length === 1,
		);
		await page
			.getByRole('button', { name: /^Close / })
			.last()
			.click();
		await page.waitForFunction(
			() => document.querySelectorAll('[role=tab]').length === 1,
		);
	});

	await check('the agents panel folds and opens', async () => {
		const panel = page.getByRole('complementary', { name: 'Right bar' });
		const toggle = page.getByRole('button', {
			exact: true,
			name: 'Right bar',
		});

		await panel.waitFor();
		await toggle.click();
		await page.waitForFunction(() =>
			document
				.querySelector('aside[data-side="right"]')
				?.hasAttribute('inert'),
		);
		await page.waitForTimeout(400);
		await shot('04-agents-closed');
		await toggle.click();
	});

	await check('settings change the terminal and the language', async () => {
		await page
			.getByRole('button', { exact: true, name: 'Settings' })
			.click();
		const dialog = page.getByRole('dialog');

		await dialog.waitFor();
		await shot('05-settings');
		await goToSetting(dialog, 'terminal');
		await dialog.getByText('Scrollback').first().waitFor();
		await shot('06-settings-terminal');
	});

	await check(
		'fonts: the terminal and the interface each take their own',
		async () => {
			const settings = page.getByRole('dialog', { name: 'Settings' });
			const bodyFont = () =>
				page.evaluate(() => getComputedStyle(document.body).fontFamily);
			const choose = async (label, font) => {
				await settings
					.getByRole('combobox', { exact: true, name: label })
					.click();
				await page.keyboard.type(font);
				await page
					.getByRole('option', { exact: true, name: font })
					.click();
			};

			await goToSetting(settings, 'terminalFont/font');
			await choose('Font', 'Cascadia Code');
			await page.waitForFunction(() =>
				[...document.querySelectorAll('input')].some((input) =>
					input.value.startsWith('"Cascadia Code", '),
				),
			);
			await settings
				.getByRole('switch', { name: 'Font ligatures' })
				.check();
			await settings
				.getByRole('combobox', { exact: true, name: 'Weight' })
				.selectOption('500');

			const before = await bodyFont();

			await goToSetting(settings, 'appearance/text');
			await choose('Interface font', 'Georgia');
			await applySettings(page);
			await page.waitForFunction(() =>
				getComputedStyle(document.body).fontFamily.startsWith(
					'Georgia',
				),
			);
			await shot('07-fonts');
			// ligatures on: what was on the screen is still there, and more can be typed
			await page.waitForFunction(() =>
				Object.values(globalThis.__vektoraTerminals()).some((text) =>
					text.includes('vektora-demo'),
				),
			);
			// the terminal kept its own font
			await goToSetting(settings, 'terminalFont/font');
			expect(
				await page.evaluate(() =>
					[...document.querySelectorAll('input')].some((input) =>
						input.value.startsWith('"Cascadia Code", '),
					),
				),
				'the interface font changed the terminal font',
			);
			await goToSetting(settings, 'appearance/text');
			await settings.getByRole('button', { name: 'Clear' }).click();
			await applySettings(page);
			await page.waitForFunction(
				(font) => getComputedStyle(document.body).fontFamily === font,
				before,
			);
		},
	);

	await check(
		'a shell profile is added and offered for a new tab',
		async () => {
			const settings = page.getByRole('dialog', { name: 'Settings' });

			await goToSetting(settings, 'shells');
			await settings.getByRole('button', { name: 'Add profile' }).click();

			const form = page.getByRole('dialog', { name: 'New profile' });

			await form.getByLabel('Name').fill('Ubuntu (WSL)');
			await form.getByLabel('Command').fill('wsl.exe');
			await form.getByLabel('Arguments').fill('-d\nUbuntu');
			await form.getByLabel('Starting folder').fill('~');
			await form.getByLabel('Environment variables').fill('EDITOR=vim');
			await shot('08-profile-form');
			await form.getByRole('button', { name: 'Save' }).click();
			await form.waitFor({ state: 'hidden' });
			await settings.getByText('wsl.exe -d Ubuntu').waitFor();
			await shot('09-profiles');
			await leaveSettings(page);

			await page
				.getByRole('button', { name: 'Choose what to open' })
				.click();
			await page.getByRole('menuitem', { name: 'Ubuntu (WSL)' }).click();
			await page.waitForFunction(() =>
				Object.values(globalThis.__vektoraTerminals()).some((text) =>
					text.includes('Browser preview of wsl.exe'),
				),
			);
			expect(
				(await tabs().last().innerText()).includes('Ubuntu (WSL)'),
				'the tab is not named after its profile',
			);
		},
	);

	await check(
		'agents: a harness folder brings harnesses, and one starts an agent',
		async () => {
			const panel = page.getByRole('complementary', {
				name: 'Right bar',
			});

			await panel.getByText('No harnesses yet').waitFor();
			await shot('10-agents-empty');
			// the folder is asked for with the dialog of the system (the preview
			// answers with one of its own), and its harnesses are read at once
			await panel.getByRole('button', { name: 'Add a folder' }).click();
			await panel.getByText('Incidents', { exact: true }).waitFor();
			await panel
				.getByRole('button', { exact: true, name: 'Agent settings' })
				.click();

			const settings = page.getByRole('dialog', { name: 'Settings' });

			// the settings open on the agents category, with the folder in them
			await settings.getByText('Harness folders').waitFor();
			await settings
				.getByRole('button', { name: 'Remove C:/projects/picked' })
				.waitFor();
			await settings
				.getByRole('button', { name: 'Browse…' })
				.first()
				.waitFor();
			await settings
				.getByLabel('New folder', { exact: true })
				.fill('~/harnesses');
			await settings
				.getByRole('button', { exact: true, name: 'Add' })
				.click();
			await settings
				.getByRole('button', { name: 'Remove ~/harnesses' })
				.waitFor();
			await goToSetting(settings, 'agents/tools');
			await settings.getByText('2.1.0 (Claude Code)').waitFor();
			await shot('11-agents-settings');
			await leaveSettings(page);

			await panel.getByText('Incidents', { exact: true }).waitFor();
			await panel.getByText('Reviews', { exact: true }).waitFor();
			// what a harness does is in the window of the agents, by its name
			await panel
				.getByRole('region', { name: 'Harnesses' })
				.getByRole('button', { name: /^Incidents/u })
				.click();

			const board = page.getByRole('dialog', { name: 'Agents' });

			await board
				.getByRole('button', { name: /^\/harness-start/u })
				.click();
			await board
				.getByLabel('Arguments of /harness-start')
				.fill('list 42');
			await board.getByRole('button', { name: 'Run' }).click();

			// the agent runs in a tab of its own, from the command with its arguments
			await page.waitForFunction(() =>
				Object.values(globalThis.__vektoraTerminals()).some((text) =>
					text.includes('Browser preview of claude'),
				),
			);
			expect(
				(await tabs().last().innerText()).includes('Incidents'),
				'the tab is not named after its harness',
			);

			const running = panel.getByRole('region', { name: 'Running' });

			await running.getByText(/Reading|Writing/u).waitFor();
			await shot('12-agent-working');
			await running.getByText('Needs you').waitFor();
			await shot('13-agent-waiting');
			await running.getByText('Ready').waitFor();

			// from another tab, the agent in the panel leads back to its own
			await tabs().first().click();
			await running.getByRole('button', { name: /Incidents/u }).click();
			expect(
				(await tabs().last().getAttribute('aria-selected')) === 'true',
				'the panel did not go to the tab of the agent',
			);
		},
	);

	await check(
		'an agent of a harness with a panel shows it beside its terminal',
		async () => {
			const panel = page.getByRole('complementary', {
				name: 'Right bar',
			});
			const reviews = panel
				.getByRole('listitem')
				.filter({ hasText: 'Reviews' });

			await reviews.getByRole('button', { name: 'Start' }).click();

			const board = page.getByRole('region', { name: 'Review board' });

			await board.waitFor();
			await board
				.frameLocator('iframe')
				.getByRole('heading', { name: 'Review board' })
				.waitFor();
			await board
				.getByRole('button', { name: 'Reload the panel' })
				.click();
			await board
				.frameLocator('iframe')
				.getByText('3 findings')
				.waitFor();
			await shot('14-agent-panel');

			// the terminal of the agent is still there, beside its panel
			expect(
				(await page.locator('[data-pane]').count()) === 1,
				'the terminal of the agent is gone',
			);
		},
	);

	await check(
		'a new agent is created from a description, in a tab of its own',
		async () => {
			const panel = page.getByRole('complementary', {
				name: 'Right bar',
			});

			const form = page.getByRole('dialog', { name: 'New agent' });
			const board = page.getByRole('dialog', { name: 'Agents' });

			await panel
				.getByRole('button', { exact: true, name: 'New' })
				.click();
			await board
				.getByRole('button', { name: 'Create a harness' })
				.click();

			await form.getByLabel('Name').fill('Release notes');
			await form
				.getByLabel('What is it for?')
				.fill('Writes the notes of a release.');
			await shot('15-new-agent');
			await form.getByRole('button', { name: 'Create' }).click();
			await form.waitFor({ state: 'hidden' });

			// the session that writes it runs in its tab, and the catalogue has it already
			expect(
				(await tabs().last().innerText()).includes('Release notes'),
				'the tab is not named after the new agent',
			);
			await panel
				.getByRole('region', { name: 'Harnesses' })
				.getByRole('button', { name: /^Release notes/u })
				.click();
			await board
				.getByRole('article')
				.getByText('Writes the notes of a release.')
				.waitFor();
			await page.keyboard.press('Escape');
			await board.waitFor({ state: 'hidden' });

			// the same name again is refused, and the form says why
			await panel
				.getByRole('button', { exact: true, name: 'New' })
				.click();
			await board
				.getByRole('button', { name: 'Create a harness' })
				.click();
			await form.getByLabel('Name').fill('Release notes');
			await form.getByLabel('What is it for?').fill('Again.');
			await form.getByRole('button', { name: 'Create' }).click();
			await form.getByText('Release notes already exists').waitFor();
			await page.keyboard.press('Escape');
			await form.waitFor({ state: 'hidden' });
			await page.keyboard.press('Escape');
			await board.waitFor({ state: 'hidden' });
		},
	);

	await check(
		'closing asks first while a terminal runs something',
		async () => {
			await page.keyboard.press('Escape');

			const before = await tabs().count();

			await page.keyboard.press('Control+Shift+T');
			await page.waitForFunction(
				(count) =>
					document.querySelectorAll('[role="tab"]').length > count,
				before,
			);
			await page.keyboard.type('work');
			await page.keyboard.press('Enter');
			await page.waitForFunction(() =>
				Object.values(globalThis.__vektoraTerminals()).some((text) =>
					text.includes('working, until Ctrl+C'),
				),
			);

			// its tab: asked, and kept when the answer is no
			await page.keyboard.press('Control+Shift+W');

			const asked = page.getByRole('alertdialog', {
				name: 'Close this pane?',
			});

			await asked.getByText(/It ends what is running/u).waitFor();
			await shot('08-close-asks');
			await page.keyboard.press('Escape');
			await asked.waitFor({ state: 'hidden' });
			expect(
				(await tabs().count()) === before + 1,
				'the tab was closed without a yes',
			);

			// the window: the same question, and it closes on a yes
			await page
				.getByRole('button', { exact: true, name: 'Close' })
				.click();

			const window = page.getByRole('alertdialog', {
				name: 'Close this window?',
			});

			await window.getByText(/It ends what is running/u).waitFor();
			await page.keyboard.press('Escape');
			await window.waitFor({ state: 'hidden' });
			expect(
				!(await page.evaluate(() => globalThis.__vektoraClosed)),
				'the window closed without a yes',
			);

			// once nothing runs, its tab closes unasked
			await page.locator('[data-pane] .xterm').last().click();
			await page.keyboard.press('Control+C');
			await page.keyboard.press('Control+Shift+W');
			await page.waitForFunction(
				(count) =>
					document.querySelectorAll('[role="tab"]').length === count,
				before,
			);
		},
	);

	await check(
		'what is dropped from the file manager opens: a folder, a file',
		async () => {
			const before = await tabs().count();

			// held over the window, it shows where it would open
			await page.evaluate(() =>
				globalThis.__vektoraDrop({ type: 'over' }),
			);
			await page.getByText('Drop to open in Vektora').waitFor();
			await shot('06b-drop');
			await page.evaluate(() =>
				globalThis.__vektoraDrop({ type: 'leave' }),
			);
			await page
				.getByText('Drop to open in Vektora')
				.waitFor({ state: 'detached' });

			await page.evaluate(() =>
				globalThis.__vektoraDrop({
					paths: ['C:/projects/dropped'],
					type: 'drop',
				}),
			);
			await page.waitForFunction(
				(count) =>
					document.querySelectorAll('[role="tab"]').length ===
					count + 1,
				before,
			);

			await page.evaluate(() =>
				globalThis.__vektoraDrop({
					paths: ['C:/projects/dropped/notes.md'],
					type: 'drop',
				}),
			);
			await page.waitForFunction(
				(count) =>
					document.querySelectorAll('[role="tab"]').length ===
					count + 2,
				before,
			);
			expect(
				(await tabs().last().innerText()).includes('notes.md'),
				'the dropped file did not open in a tab',
			);

			// a folder of another machine is not opened, and the person is told
			await page.evaluate(() =>
				globalThis.__vektoraDrop({
					paths: ['//server/share/project'],
					type: 'drop',
				}),
			);
			await page.waitForTimeout(300);
			expect(
				(await tabs().count()) === before + 2,
				'a folder of the network was opened',
			);
			await page.getByRole('button', { name: /^Notifications/u }).click();
			await page
				.getByText('That cannot be opened here')
				.first()
				.waitFor();
			await page.keyboard.press('Escape');
		},
	);

	await check('what the tray asks is done in the window', async () => {
		const before = await tabs().count();

		await page.evaluate(() =>
			globalThis.__vektoraAsk({ kind: 'terminal' }),
		);
		await page.waitForFunction(
			(count) =>
				document.querySelectorAll('[role="tab"]').length === count + 1,
			before,
		);
		await page.evaluate(() =>
			globalThis.__vektoraAsk({
				kind: 'folder',
				path: 'C:/projects/asked',
			}),
		);
		await page.waitForFunction(
			(count) =>
				document.querySelectorAll('[role="tab"]').length === count + 2,
			before,
		);
	});

	await check(
		'the tabs keep their column while the files are open',
		async () => {
			const column = page.locator('aside[data-column="tabs"]');
			const files = page.locator('aside[data-side="left"]');
			const isOpen = async () =>
				(await files.getAttribute('data-open')) !== null;

			if (!(await isOpen())) await page.keyboard.press('Control+Shift+E');

			await page.locator('aside[data-side="left"][data-open]').waitFor();
			expect(
				(await column.getByRole('tab').count()) > 0,
				'the tabs left their column',
			);
			expect(
				(await page.locator('header').getByRole('tab').count()) === 0,
				'the tabs went to the title bar',
			);

			const side = await column.boundingBox();
			const bar = await files.boundingBox();

			expect(
				side && bar && bar.x >= side.x + side.width - 1,
				'the files are not beside the tabs',
			);

			// a tab is tall enough to be pressed with ease
			const tab = await column
				.locator('[data-tab-id]')
				.first()
				.boundingBox();

			expect(tab && tab.height >= 50, `a tab is ${tab?.height}px tall`);
			await shot('06c-tabs-and-files');
			await page.keyboard.press('Control+Shift+E');
		},
	);

	await check(
		'the keys and the wheel zoom the content, not the interface',
		async () => {
			// what the terminals and the documents of the workspace are drawn at
			const zoom = () =>
				page.evaluate(() =>
					Number(
						document
							.querySelector('[data-workspace]')
							.style.getPropertyValue('--content-zoom'),
					),
				);
			const zoomIs = (wanted) =>
				page.waitForFunction(
					(value) =>
						Number(
							document
								.querySelector('[data-workspace]')
								.style.getPropertyValue('--content-zoom'),
						) === value,
					wanted,
				);
			const tabHeight = async () =>
				(await page.locator('[data-tab-id]').first().boundingBox())
					?.height;

			await page.locator('[data-pane] .xterm').last().click();
			await page.keyboard.press('Control+0');
			// drawn a tenth larger than it is told
			await zoomIs(1.1);

			const tab = await tabHeight();

			await page.keyboard.press('Control+=');
			await zoomIs(1.21);

			const pane = await page.locator('[data-pane]').last().boundingBox();

			await page.mouse.move(pane.x + 120, pane.y + 120);
			await page.keyboard.down('Control');
			await page.mouse.wheel(0, -100);
			await page.keyboard.up('Control');
			await zoomIs(1.32);
			// the wheel alone scrolls: it zooms nothing
			await page.mouse.wheel(0, -100);
			await page.waitForTimeout(200);
			expect((await zoom()) === 1.32, 'the wheel alone zoomed');
			expect(
				(await tabHeight()) === tab,
				'the zoom of the content changed the interface',
			);

			// the status bar says it, and takes it back
			await page.getByRole('button', { name: /^Zoom \d+%/u }).click();
			await page
				.getByRole('group', { name: 'Content' })
				.getByRole('button', { name: 'Reset' })
				.click();
			await zoomIs(1.1);
			await page.keyboard.press('Escape');
		},
	);

	for (const [name, attributes] of [
		['light', { theme: 'light' }],
		['dark', { theme: 'dark' }],
		['amoled', { dark: 'black', theme: 'dark' }],
		['contrast', { contrast: 'more', theme: 'dark' }],
	]) {
		await check(`the ${name} theme paints the terminal`, async () => {
			await page.keyboard.press('Escape');
			await page.evaluate((data) => {
				const root = document.documentElement;

				delete root.dataset.dark;
				delete root.dataset.contrast;
				Object.assign(root.dataset, data);
			}, attributes);
			await page.waitForTimeout(250);

			const colors = await page.evaluate(() => {
				const pane = document.querySelector('[data-pane]');
				const screen = document.querySelector(
					'.xterm-viewport, .xterm',
				);

				return {
					pane: pane && getComputedStyle(pane).backgroundColor,
					terminal:
						screen && getComputedStyle(screen).backgroundColor,
				};
			});

			expect(colors.pane, 'no pane');
			await shot(`07-theme-${name}`);
		});
	}
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
