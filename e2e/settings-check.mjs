#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), how the settings
 * are laid out and what a terminal does with an image that is pasted: the settings
 * are in sections, some with parts, under six headings, and can be searched, each setting is in
 * the one it belongs to and still keeps what is chosen, a shortcut is changed by pressing
 * it, the options of Claude are written with the rest, once they are applied, and an image in the clipboard is typed as the path of a file, while text
 * is pasted as text. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/settings-check.mjs [--shots <dir>]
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
	const SECTIONS = {
		General: [
			'Appearance',
			'Accessibility',
			'Keyboard',
			'Notifications',
			'Startup and session',
			'Settings folder',
			'About',
		],
		Workspace: [
			'Tabs',
			'Panels and status bar',
			'Links and browser',
			'Windows',
		],
		Terminal: ['Behavior', 'Font and cursor', 'Shells'],
		Code: ['Editor', 'Autocomplete', 'Explorer', 'Local history', 'Spelling', 'Git'],
		Agents: [
			'Harnesses',
			'At work',
			'Cards and messages',
			'Claude',
			'Tasks',
		],
		Connections: ['Variables and secrets', 'Data', 'Network'],
	};
	const settings = page.getByRole('dialog', { name: 'Settings' });
	// changes that come one right after another are written together, a moment later
	const kept = async () => {
		await applySettings(page);
		await page.waitForTimeout(350);

		return page.evaluate(() => globalThis.__vektoraConfig());
	};
	const openSettings = async () => {
		if (await settings.isVisible()) return;

		await page
			.getByRole('button', { exact: true, name: 'Settings' })
			.click();
		await settings.waitFor();
	};
	const closeSettings = async () => {
		if (!(await settings.isVisible())) return;

		await leaveSettings(page);
	};
	const category = async (place) => {
		await openSettings();
		await goToSetting(settings, place);
	};
	/** What the terminal of the preview holds on its screen. */
	const screen = () =>
		page.evaluate(() =>
			[...document.querySelectorAll('.xterm-rows > div')]
				.map((row) => row.textContent)
				.join('\n'),
		);

	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
	await page
		.context()
		.grantPermissions(['clipboard-read', 'clipboard-write']);

	await page.goto(url, { waitUntil: 'networkidle' });
	await page.evaluate(() => document.fonts.ready);

	await check(
		'the settings are in sections, by what they are of',
		async () => {
			await openSettings();

			const names = await settings
				.locator('[data-section]')
				.evaluateAll((tabs) =>
					tabs.map((tab) => tab.textContent.trim()),
				);
			const wanted = Object.values(SECTIONS).flat();

			await shot('01-settings-categories');
			expect(
				JSON.stringify(names) === JSON.stringify(wanted),
				`the sections are ${JSON.stringify(names)}`,
			);
			for (const group of Object.keys(SECTIONS))
				await settings
					.getByRole('tablist', { name: 'Sections of the settings' })
					.getByText(group, { exact: true })
					.first()
					.waitFor();
		},
	);

	await check('no text of a group touches its edge', async () => {
		const close = [];

		await openSettings();

		const sections = await settings
			.locator('[data-section]')
			.evaluateAll((all) => all.map(({ dataset }) => dataset.section));
		const places = [];

		for (const section of sections) {
			await category(section);

			const parts = await settings
				.locator('[data-parts] [data-value]')
				.evaluateAll((all) => all.map(({ dataset }) => dataset.value));

			places.push(
				...(parts.length > 0
					? parts.map((part) => `${section}/${part}`)
					: [section]),
			);
		}

		for (const name of places) {
			await category(name);
			await page.waitForTimeout(150);
			close.push(
				...(await settings.evaluate((dialog, where) => {
					const found = [];

					for (const group of dialog.querySelectorAll(
						'[data-settings-rows]',
					)) {
						const box = group.getBoundingClientRect();
						const words = document.createTreeWalker(
							group,
							NodeFilter.SHOW_TEXT,
						);

						while (words.nextNode()) {
							const { currentNode: node } = words;

							// code goes on past its edge: it is scrolled
							if (node.parentElement.closest('.cm-editor'))
								continue;

							const range = document.createRange();

							range.selectNodeContents(node);

							const text = range.getBoundingClientRect();

							// hidden for the eyes: it is there for who listens
							if (
								!node.data.trim() ||
								text.width < 2 ||
								node.parentElement.clientWidth === 1 ||
								!node.parentElement.checkVisibility({
									opacityProperty: true,
									visibilityProperty: true,
								}) ||
								node.parentElement.closest(
									'pre, [popover]:not(:popover-open)',
								)
							)
								continue;

							const gaps = [
								text.left - box.left,
								box.right - text.right,
								text.top - box.top,
								box.bottom - text.bottom,
							].map(Math.round);

							if (
								gaps[0] < 12 ||
								gaps[1] < 8 ||
								gaps[2] < 6 ||
								gaps[3] < 6
							)
								found.push(
									`${where}: «${node.data.trim().slice(0, 40)}» ${gaps}`,
								);
						}
					}

					return found;
				}, name)),
			);
		}

		expect(close.length === 0, close.join(' | '));
	});

	await check('how the app looks is all in Appearance', async () => {
		// what the kit brings, then the fonts and the window
		await category('appearance/theme');
		await settings.getByText('Theme', { exact: true }).first().waitFor();
		await category('appearance/text');
		await settings.getByText('Interface font').waitFor();
		await category('appearance/window');
		await settings.getByText('Window material', { exact: true }).waitFor();
		await shot('02-appearance');
	});

	await check(
		'a terminal has what it does, how it pastes, and its shells',
		async () => {
			await category('terminal/behavior');
			await settings.getByText('Scrollback').first().waitFor();
			await category('terminal/clipboard');
			await settings.getByText('Copy on select').waitFor();
			await settings.getByText('Paste images as a file').waitFor();
			await category('shells');
			await settings
				.getByRole('button', { name: /profile/iu })
				.first()
				.waitFor();
			await shot('03-terminal');
			expect(
				(await kept()).terminal.pasteImages === true,
				'pasting images is off by default',
			);
		},
	);

	await check('another category is shown from its top', async () => {
		const panel = settings.getByRole('tabpanel').or(
			// a panel that scrolls is a region
			settings.locator('[id$="-panel"]'),
		);
		const top = () => panel.first().evaluate((node) => node.scrollTop);

		await category('editor/view');
		await panel.first().evaluate((node) => node.scrollTo(0, 400));
		expect((await top()) > 100, 'the section did not scroll');
		await category('claude');
		expect((await top()) === 0, `it starts at ${await top()}`);
	});

	await check('the entries of the file manager go on and off', async () => {
		await category('explorer');

		const modern = settings.getByRole('switch', {
			name: 'In the first menu of Windows 11',
		});
		const dialog = page.getByRole('alertdialog');

		await settings
			.getByRole('switch', { name: 'Open with Vektora' })
			.click();
		await modern.click();
		// it says what it installs before doing it
		await dialog.getByText('asks for an administrator').waitFor();
		await shot('explorer-ask');
		await dialog.getByRole('button', { name: 'Cancel' }).click();
		expect(!(await modern.isChecked()), 'it was put with no yes');
		await modern.click();
		await dialog.getByRole('button', { name: 'Add it' }).click();
		await dialog.waitFor({ state: 'detached' });
		expect(await modern.isChecked(), 'it was not put');
		// going to the end of a long page moves the page, and not the window it is in
		await category('vault');
		await settings.getByText('Settings file').scrollIntoViewIfNeeded();
		expect(
			await settings.evaluate((dialog) =>
				[dialog, ...dialog.querySelectorAll('*')].every(
					(part) =>
						!['clip', 'hidden'].includes(
							getComputedStyle(part).overflowY,
						) || part.scrollTop === 0,
				),
			),
			'the window of the settings was moved inside its frame',
		);
		await shot('explorer');
	});

	await check(
		'the tabs, the bars and the memory have their place',
		async () => {
			await category('startup');
			await settings.getByText('Memory saver').waitFor();
			await category('panels/bars');
			await settings.getByText('Reset layout').first().waitFor();
			await category('tabs/layout');
			await settings.getByText('Tabs position').waitFor();
			await shot('04-tabs');
			await settings
				.getByRole('radiogroup', { name: 'Tabs position' })
				.getByRole('radio', { name: 'Top' })
				.click();
			expect(
				(await kept()).window.tabs === 'top',
				'the place of the tabs was not kept',
			);
			// what moved away is not here any more
			expect(
				(await settings
					.getByText('Window material', { exact: true })
					.count()) === 0,
				'the material of the window is still in the workspace',
			);
		},
	);

	await check('how an agent tells is with the notifications', async () => {
		await category('notifications');

		const sound = settings.getByRole('switch', {
			exact: true,
			name: 'Sound',
		});

		await sound.scrollIntoViewIfNeeded();
		await shot('05-notifications');
		await sound.check();
		expect(
			(await kept()).agents.alerts.sound === true,
			'the sound was not kept',
		);
		await leaveSettings(page);
	});

	await check(
		'what was only in the file has a place in the dialog',
		async () => {
			await openSettings();
			await category('terminalFont/cursor');
			await settings
				.getByRole('radiogroup', { name: 'Cursor shape' })
				.getByRole('radio', { name: 'Underline' })
				.click();
			await category('shells');
			await settings
				.getByRole('switch', { name: 'Shell integration' })
				.uncheck();

			await category('notifications');

			const long = settings.getByRole('spinbutton', {
				name: 'A long command',
			});

			await long.fill('30');
			await long.press('Tab');
			await category('git/commits');

			const prompt = settings.getByRole('textbox', {
				name: 'Instructions for the commit message',
			});

			await prompt.fill('Short. {diff}');
			await prompt.press('Tab');
			await category('git/trust');
			await settings.getByText('None yet.').waitFor();
			await shot('05b-workspace-git');
			await category('appearance/window');
			await settings
				.getByRole('radiogroup', { name: 'Window buttons' })
				.getByRole('radio', { name: 'Left' })
				.click();

			const config = await kept();

			expect(
				config.terminal.cursorStyle === 'underline' &&
					config.terminal.shellIntegration === false &&
					config.terminal.longCommandSeconds === 30 &&
					config.git.commitPrompt === 'Short. {diff}' &&
					config.window.controls === 'start',
				`they were not kept: ${JSON.stringify([config.terminal, config.git, config.window.controls])}`,
			);
			await settings
				.getByRole('radiogroup', { name: 'Window buttons' })
				.getByRole('radio', { name: 'As the system' })
				.click();
		},
	);

	await check('an option is found by its words, and gone to', async () => {
		await openSettings();
		// written on a category, it goes to the search
		await category('appearance');
		await page.keyboard.type('long command');

		const find = settings.getByRole('searchbox', {
			name: 'Search the settings',
		});

		expect(
			(await find.inputValue()) === 'long command',
			`the search holds ${await find.inputValue()}`,
		);
		await settings
			.getByRole('region', { name: 'Results' })
			.getByRole('button', { name: /^A long command/u })
			.waitFor();
		await shot('05c-search');
		await page.keyboard.press('Enter');
		await settings
			.locator('[data-setting="A long command"][data-found]')
			.waitFor();
		expect(
			(
				await settings
					.locator('[data-section][aria-selected="true"]')
					.textContent()
			).startsWith('Notifications'),
			'it went to another category',
		);
		await find.fill('nothing of this');
		await settings.getByText('No option has those words.').waitFor();
		// the first Escape is for what was written
		await page.keyboard.press('Escape');
		await settings.getByRole('tabpanel').first().waitFor();
	});

	await check('what is not as it came is marked, and put back', async () => {
		await category('git/branches');

		const before = (await kept()).git?.look;
		const reset = settings.getByRole('button', { name: 'Reset section' });

		await settings
			.getByRole('radio', { exact: true, name: 'Compact' })
			.click();
		await settings
			.locator('[data-setting="Style of the branch and its remote"]')
			.locator('[data-changed]')
			.waitFor();
		await shot('05i-changed');
		await reset.click();

		const ask = page.getByRole('alertdialog');

		// it says what goes back before it does
		await ask.getByText(/Style of the branch and its remote/u).waitFor();
		await shot('05j-reset');
		await ask.getByRole('button', { name: 'Reset' }).click();
		await reset.waitFor({ state: 'detached' });
		expect(
			(await kept()).git?.look === before,
			`it is ${(await kept()).git?.look}`,
		);
	});

	await check('a shortcut is changed by pressing it', async () => {
		await category('keyboard/tabs');

		const next = settings.getByRole('button', { name: /^Next tab: / });

		await next.click();
		await page.keyboard.press('k');
		await settings.getByText('Add Ctrl or Alt').waitFor();
		await page.keyboard.press('Control+Shift+K');
		expect(
			(await kept()).keybindings.nextTab === 'mod+shift+k',
			`it is ${(await kept()).keybindings.nextTab}`,
		);
		await settings
			.getByText('Also used by: Search in everything')
			.waitFor();
		await shot('05d-keyboard');
		// Escape leaves the keys as they were, and the settings open
		await next.click();
		await page.keyboard.press('Escape');
		await settings
			.getByRole('button', { name: 'Restore the shortcut of: Next tab' })
			.click();
		expect(
			(await kept()).keybindings.nextTab === 'alt+arrowdown',
			'the one it came with is not back',
		);
	});

	await check('the options of Claude wait to be saved', async () => {
		await category('claude/options');

		const model = settings.getByRole('combobox', { name: 'Model' });

		await model.waitFor();
		expect((await model.inputValue()) === 'opus', 'the model is another');
		await model.selectOption({ label: 'As Claude decides' });
		await settings
			.getByRole('switch', { name: 'Compact by itself' })
			.uncheck();

		await settings
			.getByRole('button', { name: '2 changes not applied' })
			.click();
		await settings.getByText('autoCompactEnabled').waitFor();
		await shot('05e-claude');
		await page.keyboard.press('Escape');
		await applySettings(page);
		await category('keyboard');
		await category('claude/options');
		await settings.getByRole('combobox', { name: 'Model' }).waitFor();
		expect(
			!(await settings
				.getByRole('switch', { name: 'Compact by itself' })
				.isChecked()),
			'what was saved is not there',
		);
		// of the person now: it can be left to Claude again
		await settings.getByRole('button', { name: 'Reset' }).click();
		expect(
			await settings
				.getByRole('switch', { name: 'Compact by itself' })
				.isChecked(),
			'it is not as Claude decides',
		);
		await settings.getByRole('button', { name: 'Discard' }).click();
	});

	await check('how files are read is told once, for all', async () => {
		await category('editor/view');
		await settings.getByRole('switch', { name: 'Break long' }).check();
		await settings
			.getByRole('radiogroup', { name: 'Width of a tab' })
			.getByRole('radio', { name: '2' })
			.check({ force: true });
		await shot('05f-files');

		const { editor } = await kept();

		expect(
			editor.wrap === true && editor.tabSize === 2,
			JSON.stringify(editor),
		);
	});

	await check('what VS Code has is taken in part, and undone', async () => {
		const dialog = page.getByRole('dialog', {
			name: 'Import from VS Code',
		});
		const box = (name) => dialog.getByRole('checkbox', { name });

		await category('editor/type');
		await settings
			.getByRole('button', { name: 'Import from VS Code' })
			.click();
		await box('Size of the code').waitFor();
		// its zoom is of its screen: it is told, not marked
		expect(
			!(await box('Interface zoom').isChecked()),
			'the zoom is marked',
		);
		await dialog
			.getByRole('combobox', { name: 'Profile of VS Code' })
			.selectOption({ label: 'Node' });
		await box('Colour theme').waitFor();
		await shot('05g-vscode');
		await box('Size of the code').uncheck();
		await dialog.getByRole('button', { name: /^Take \d/u }).click();
		await dialog.waitFor({ state: 'hidden' });

		const taken = await kept();

		expect(
			taken.window.themeDark === 'vercel-2024-dark' &&
				taken.editor.fontSize === 13.5 &&
				taken.editor.fontFamily.includes('Cascadia Code'),
			JSON.stringify([taken.window.themeDark, taken.editor]),
		);
		await page.getByRole('button', { exact: true, name: 'Undo' }).click();

		const back = await kept();

		expect(
			back.window.themeDark === '' && back.editor.fontFamily === '',
			JSON.stringify([back.window.themeDark, back.editor.fontFamily]),
		);
	});

	await check('the quick panel opens each category of the app', async () => {
		await closeSettings();
		for (const name of ['Appearance', 'Tabs', 'Shells']) {
			await quick(`Settings: ${name}`);
			await settings.waitFor();
			expect(
				(
					await settings
						.locator('[data-section][aria-selected="true"]')
						.textContent()
				).startsWith(name),
				`«Settings: ${name}» opened another category`,
			);
			await leaveSettings(page);
		}
	});

	await check(
		'an image that is pasted is typed as the path of a file',
		async () => {
			await closeSettings();
			await page.getByRole('button', { name: /^New terminal/u }).click();
			await page.getByRole('tab').first().waitFor();
			await page.locator('.xterm').first().click();
			// a real image in the clipboard of the browser, and nothing else
			await page.evaluate(async () => {
				const canvas = document.createElement('canvas');

				canvas.width = 4;
				canvas.height = 4;
				canvas.getContext('2d').fillRect(0, 0, 4, 4);

				const blob = await new Promise((done) =>
					canvas.toBlob(done, 'image/png'),
				);

				await navigator.clipboard.write([
					new ClipboardItem({ 'image/png': blob }),
				]);
			});
			await page.keyboard.press('Control+V');
			await page.waitForFunction(() =>
				[...document.querySelectorAll('.xterm-rows > div')].some(
					(row) => row.textContent.includes('paste-demo-'),
				),
			);
			await shot('06-pasted-image');

			const seen = await screen();

			expect(
				/vektora\\paste\\paste-demo-\d+\.png/u.test(
					seen.replaceAll('\n', ''),
				),
				`the terminal holds: ${seen.slice(0, 300)}`,
			);
		},
	);

	await check('text is still pasted as text', async () => {
		await page.keyboard.press('Control+C');
		await page.evaluate(() =>
			navigator.clipboard.writeText('plain-words-here'),
		);
		await page.keyboard.press('Control+V');
		await page.waitForFunction(() =>
			[...document.querySelectorAll('.xterm-rows > div')].some((row) =>
				row.textContent.includes('plain-words-here'),
			),
		);
	});

	await check('with the setting off, an image is not kept', async () => {
		await category('terminal/clipboard');
		await settings
			.getByRole('switch', { name: 'Paste images as a file' })
			.uncheck();
		await leaveSettings(page);
		await page
			.getByRole('button', { exact: true, name: 'New tab' })
			.click();
		await page.waitForFunction(
			() => document.querySelectorAll('[role="tab"]').length === 2,
		);
		await page.locator('[data-pane-frame]:visible .xterm').click();
		await page.evaluate(async () => {
			const canvas = document.createElement('canvas');

			canvas.width = 2;
			canvas.height = 2;

			const blob = await new Promise((done) =>
				canvas.toBlob(done, 'image/png'),
			);

			await navigator.clipboard.write([
				new ClipboardItem({ 'image/png': blob }),
			]);
		});
		await page.keyboard.press('Control+V');
		await page.waitForTimeout(800);
		expect(
			!(
				await page
					.locator('[data-pane-frame]:visible .xterm-rows')
					.textContent()
			).includes('paste-demo-'),
			'the image was kept',
		);
	});

	await check(
		'the settings go to a folder of your own, with its git and its sealed secrets',
		async () => {
			await category('vault');

			const where = settings.locator('[data-vault-folder]');
			const told = (text) => page.getByText(text).first().waitFor();

			expect(
				(await where.innerText()).includes('vektora'),
				'the folder of the system is not told',
			);
			await settings
				.getByRole('button', { name: 'Choose a folder' })
				.click();
			await told('3 things were taken to the folder.');
			await settings
				.getByText('Start Vektora again to use it.')
				.waitFor();
			expect(
				(await where.innerText()).includes('picked'),
				'the folder that was chosen is not told',
			);

			// started again from here, once it is asked for
			await settings.getByRole('button', { name: 'Start again' }).click();
			await page
				.getByRole('alertdialog')
				.getByText(/Your tabs come back/u)
				.waitFor();
			await page
				.getByRole('alertdialog')
				.getByRole('button', { name: 'Cancel' })
				.click();
			await page
				.locator('dialog[open]')
				.nth(1)
				.waitFor({ state: 'detached' });

			// its changes are kept from here, all in one commit
			await settings.getByText(/files? changed/u).waitFor();
			await settings
				.getByRole('textbox', { name: 'What the commit says' })
				.fill('Settings of today');
			await settings
				.getByRole('button', { exact: true, name: 'Commit' })
				.click();
			await told('The changes were committed.');
			await settings.getByText('Nothing changed').waitFor();
			await shot('vault-git');

			// the secrets go in it only sealed, with words written twice
			const seal = settings.getByRole('button', {
				exact: true,
				name: 'Seal',
			});
			const words = (name) => settings.getByLabel(name, { exact: true });

			await words('Words to seal with').fill('correct horse battery');
			await words('The same words, again').fill('correct horse');
			await settings.getByText('They are not the same words.').waitFor();
			expect(await seal.isDisabled(), 'words that differ may seal');
			await words('The same words, again').fill('correct horse battery');
			expect(
				!(await settings
					.getByRole('checkbox', { name: /open sessions too/u })
					.isChecked()),
				'the open sessions go without being asked for',
			);
			await seal.click();
			await told('2 secrets were sealed in the folder.');
			await words('The words they were sealed with').fill('other words');
			await settings
				.getByRole('button', { exact: true, name: 'Open' })
				.click();
			await told(/Those are not the words they were sealed with/u);
			await words('The words they were sealed with').fill(
				'correct horse battery',
			);
			await settings
				.getByRole('button', { exact: true, name: 'Open' })
				.click();
			await told('2 secrets are now in the store of this computer.');
			await shot('vault-secrets');

			await settings
				.getByRole('button', { name: 'Use the one of the system' })
				.click();
			await page
				.getByRole('alertdialog')
				.getByRole('button', { name: 'Use the one of the system' })
				.click();
			await settings
				.getByRole('button', { name: 'Choose a folder' })
				.waitFor();
			// the question is still leaving: a key pressed now would go to it
			await page
				.locator('dialog[open]')
				.nth(1)
				.waitFor({ state: 'detached' });
			await closeSettings();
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
