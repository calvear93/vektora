// @ts-check
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what makes Vektora
 * quick to use: closing and maximizing panes, the menus of a right click, the quick
 * panel, tabs that are named, coloured, grouped and put at the side, the avatars of
 * the agents and the git panel. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/ux-check.mjs [--shots <dir>]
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
	const tabs = () => page.getByRole('tab');
	const panes = () => page.locator('[data-pane]');
	const menu = (name) => page.getByRole('menu', { name });
	const quick = async (text) => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		// the commit box has a picker too: the one of the quick panel is named
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
		await page.keyboard.press('Enter');
	};

	page.on('console', (message) => {
		if (message.type() === 'error')
			problems.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await page.goto(url, { waitUntil: 'networkidle' });
	await page.evaluate(() => document.fonts.ready);
	// a window opens on its home view: the checks start from a terminal
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await tabs().first().waitFor();
	// the checks below were written for the tabs along the title bar
	await page.getByRole('button', { name: 'Search or run a command' }).click();
	await page.getByRole('combobox').fill('tabs at the top');
	await page.keyboard.press('Enter');
	await page.locator('header').first().getByRole('tab').first().waitFor();

	await check(
		'a split pane has a bar that maximizes and closes it',
		async () => {
			expect(
				(await page
					.getByRole('button', { name: 'Close pane' })
					.count()) === 0,
				'a lone pane should have no bar',
			);
			await page
				.getByRole('button', { exact: true, name: 'Split' })
				.click();
			await page
				.getByRole('button', { name: 'Close pane' })
				.nth(1)
				.waitFor();
			await shot('01-pane-bars');

			await page
				.getByRole('button', { name: 'Maximize pane' })
				.first()
				.click();
			expect(
				(await panes().count()) === 1,
				'the maximized pane is not alone',
			);
			await page.getByRole('button', { name: 'Show every pane' }).click();
			expect(
				(await panes().count()) === 2,
				'both panes did not come back',
			);

			await page
				.getByRole('button', { name: 'Close pane' })
				.first()
				.click();
			expect((await panes().count()) === 1, 'the pane did not close');
			expect(
				(await tabs().count()) === 1,
				'the tab should stay on its other pane',
			);
		},
	);

	await check(
		'a right click on a terminal opens the menu of the app',
		async () => {
			await panes()
				.first()
				.click({ button: 'right', position: { x: 200, y: 200 } });
			await menu('Terminal menu').waitFor();
			await shot('02-terminal-menu');

			const items = await menu('Terminal menu')
				.getByRole('menuitem')
				.allInnerTexts();

			for (const label of [
				'Copy',
				'Paste',
				'Select all',
				'Clear',
				'Split',
				'Close pane',
			])
				expect(
					items.some((text) => text.includes(label)),
					`no ${label} in ${items.join(', ')}`,
				);

			// with the keyboard: Escape closes it, and an item runs with Enter
			await page.keyboard.press('Escape');
			await menu('Terminal menu').waitFor({ state: 'hidden' });
			await panes()
				.first()
				.click({ button: 'right', position: { x: 200, y: 200 } });
			await menu('Terminal menu')
				.getByRole('menuitem', { name: /Split to the right/u })
				.focus();
			await page.keyboard.press('Enter');
			await page.waitForFunction(
				() => document.querySelectorAll('[data-pane]').length === 2,
			);
			await page
				.getByRole('button', { name: 'Close pane' })
				.first()
				.click();
		},
	);

	await check(
		'the quick panel goes to a tab and runs a command',
		async () => {
			await page
				.getByRole('button', { exact: true, name: 'New tab' })
				.click();
			expect((await tabs().count()) === 2, 'expected two tabs');

			await page
				.getByRole('button', { name: 'Search or run a command' })
				.click();
			await page.getByRole('combobox').waitFor();
			await shot('03-quick-panel');
			// the other tab is the first thing offered
			await page.keyboard.press('Enter');
			expect(
				(await tabs().first().getAttribute('aria-selected')) === 'true',
				'the panel did not go to the other tab',
			);

			// its shortcut opens it too
			await page.keyboard.press('Control+Shift+K');
			await page.getByRole('combobox').fill('split');
			await page.keyboard.press('Enter');
			await page.waitForFunction(
				() => document.querySelectorAll('[data-pane]').length === 2,
			);
			await page
				.getByRole('button', { name: 'Close pane' })
				.nth(1)
				.click();
		},
	);

	await check(
		'a pane is dragged to an edge of another, and out to a tab',
		async () => {
			const frames = () => page.locator('[data-pane-frame]');
			const boxes = async () =>
				Promise.all(
					(await frames().all()).map((frame) => frame.boundingBox()),
				);
			const before = await tabs().count();

			await quick('split');
			await page.waitForFunction(
				() =>
					document.querySelectorAll('[data-pane-frame]').length === 2,
			);
			// the panel is gone before the pointer is used under it
			await page.getByRole('combobox').waitFor({ state: 'detached' });
			await page.waitForTimeout(250);

			const [first, second] = await boxes();

			expect(
				second.x >= first.x + first.width - 1,
				'the panes do not start side by side',
			);

			// by its bar, to the lower half of the other one: past it is the bar at the bottom
			await page.mouse.move(first.x + 80, first.y + 12);
			await page.mouse.down();
			await page.mouse.move(first.x + 110, first.y + 60, { steps: 4 });
			await page.mouse.move(
				second.x + second.width / 2,
				second.y + second.height - 90,
				{ steps: 10 },
			);
			// where it would land is shown before it is let go
			await page.locator('[data-zone="bottom"][data-current]').waitFor();
			await shot('03b-pane-drag');
			await page.mouse.up();
			await page.waitForFunction(() => {
				const [upper, lower] = [
					...document.querySelectorAll('[data-pane-frame]'),
				].map((frame) => frame.getBoundingClientRect());

				return upper && lower && lower.top >= upper.bottom - 1;
			});
			expect(
				(await page.locator('[data-zone]').count()) === 0,
				'the zones stayed after the drop',
			);

			// Escape leaves a dragged pane where it was
			const [upper] = await boxes();

			await page.mouse.move(upper.x + 80, upper.y + 12);
			await page.mouse.down();
			await page.mouse.move(upper.x + 120, upper.y + 200, { steps: 8 });
			await page.keyboard.press('Escape');
			await page.mouse.up();
			expect(
				(await boxes())[0].y === upper.y,
				'a cancelled drag moved the pane',
			);

			// dropped among the tabs, a pane becomes one
			const strip = await page.getByRole('tablist').first().boundingBox();

			await page.mouse.move(upper.x + 80, upper.y + 12);
			await page.mouse.down();
			await page.mouse.move(upper.x + 120, upper.y + 40, { steps: 4 });
			await page.mouse.move(
				strip.x + strip.width / 2,
				strip.y + strip.height / 2,
				{ steps: 10 },
			);
			await page.mouse.up();
			await page.waitForFunction(
				() =>
					document.querySelectorAll('[data-pane-frame]').length === 1,
			);
			expect(
				(await tabs().count()) === before + 1,
				'the pane did not get a tab of its own',
			);

			// and the keyboard moves one too
			await quick('split');
			await page.waitForFunction(
				() =>
					document.querySelectorAll('[data-pane-frame]').length === 2,
			);
			await quick('Move the pane to the top');
			await page.waitForFunction(() => {
				const [upper, lower] = [
					...document.querySelectorAll('[data-pane-frame]'),
				].map((frame) => frame.getBoundingClientRect());

				return upper && lower && lower.top >= upper.bottom - 1;
			});
			await page
				.getByRole('button', { name: 'Close pane' })
				.first()
				.click();
			await tabs().last().hover();
			await page.keyboard.press('Control+Shift+W');
			await page.waitForFunction(
				(count) =>
					document.querySelectorAll('[role="tab"]').length === count,
				before,
			);
		},
	);

	await check('a tab is renamed, coloured and grouped', async () => {
		await tabs().first().dblclick();
		await page.getByRole('textbox', { name: /^Name of/u }).fill('server');
		await page.keyboard.press('Enter');
		expect(
			(await tabs().first().innerText()).includes('server'),
			'the tab did not take its name',
		);

		await tabs().first().click({ button: 'right' });
		await menu('Menu of server').waitFor();
		await shot('04-tab-menu');
		await menu('Menu of server')
			.getByRole('menuitem', { exact: true, name: 'Color' })
			.click();
		await menu('Menu of server')
			.getByRole('menuitemcheckbox', { name: 'Green' })
			.click();
		await page.locator('[data-color="green"]').first().waitFor();

		await tabs().first().click({ button: 'right' });
		await menu('Menu of server')
			.getByRole('menuitem', { name: 'New group' })
			.click();
		// a new group asks for its name right away
		await page
			.getByRole('textbox', { name: /^Name of Group 1/u })
			.fill('api');
		await page.keyboard.press('Enter');
		await page.getByRole('button', { name: /^api, 1 tab/u }).waitFor();
		await shot('05-tab-group');

		// folded, a group hides its tabs, but the one the person is on
		await tabs().nth(1).click();
		await page.getByRole('button', { name: /^api, 1 tab/u }).click();
		await page.waitForFunction(
			() => document.querySelectorAll('[role="tab"]').length === 1,
		);
		await page.getByRole('button', { name: /^api, 1 tab/u }).click();
		await page.waitForFunction(
			() => document.querySelectorAll('[role="tab"]').length === 2,
		);
	});

	await check('the tabs go to the side, with their folders', async () => {
		await quick('Show the tabs in a column');

		const rail = page.getByRole('navigation', { name: 'Tabs' });

		await rail.getByRole('tab').nth(1).waitFor();
		expect(
			(await page.locator('header').first().getByRole('tab').count()) ===
				0,
			'the title bar still has tabs',
		);
		await shot('06-tabs-side');

		await rail.getByRole('button', { name: 'Show icons only' }).click();
		await rail.getByRole('button', { name: 'Show names' }).waitFor();
		await shot('07-tabs-side-narrow');
		await rail.getByRole('button', { name: 'Show names' }).click();
	});

	await check(
		'git: a file is staged and committed, and its changes are shown',
		async () => {
			await page.keyboard.press('Control+Shift+G');

			const git = page.getByRole('region', { name: 'Git' });

			const routes = git.getByRole('button', {
				name: /^M\s*routes\.ts/u,
			});

			await routes.waitFor();
			await shot('08-git');

			await routes.click();

			const diff = page.getByRole('group', { name: /Changes of/u });

			await diff.getByText('handler: listUsers').first().waitFor();
			await shot('09-git-diff');
			await page
				.getByRole('tab', { name: /^Diff/u })
				.click({ button: 'middle' });
			await diff.waitFor({ state: 'detached' });

			await git.getByRole('button', { name: 'Stage routes.ts' }).click();
			await git
				.getByRole('region', { name: 'Staged' })
				.getByRole('button', { name: /^M\s*routes\.ts/u })
				.waitFor();

			// the message is written by the AI tool only when asked
			const message = git.getByRole('textbox', {
				name: 'Commit message',
			});

			expect(
				(await message.inputValue()) === '',
				'a message was written unasked',
			);
			await git.getByRole('button', { name: 'Write it with AI' }).click();
			await page.waitForFunction(
				() =>
					document.querySelector(
						'textarea[aria-label="Commit message"]',
					)?.value !== '',
			);
			await shot('10-git-message');
			await git
				.getByRole('button', { exact: true, name: 'Commit' })
				.click();
			await page.getByText(/^Committed /u).waitFor();
			expect(
				(await message.inputValue()) === '',
				'the message was not cleared',
			);
			expect(
				(await git.getByRole('region', { name: 'Staged' }).count()) ===
					0,
				'something is still staged',
			);
		},
	);

	await check(
		'git: pushing asks first, and a branch is created',
		async () => {
			const git = page.getByRole('region', { name: 'Git' });

			await git
				.getByRole('button', { exact: true, name: 'Push' })
				.click();

			const ask = page.getByRole('alertdialog');

			await ask.getByText(/Push main\?/u).waitFor();
			await shot('11-git-push');
			await ask.getByRole('button', { name: 'Push' }).click();
			await page.getByText('Pushed', { exact: true }).waitFor();

			await git.getByRole('button', { name: /^Branch: main/u }).click();
			await page
				.getByRole('dialog', { name: 'Branches' })
				.getByRole('textbox')
				.fill('feature/x');
			await page
				.getByRole('button', { name: /Create the branch feature\/x/u })
				.click();
			await git
				.getByRole('button', { name: /^Branch: feature\/x/u })
				.waitFor();
		},
	);

	await check(
		'an agent has an avatar that tells what it is doing',
		async () => {
			// a folder of harnesses, from the settings
			await quick('Settings: Harnesses');

			const settings = page.getByRole('dialog', { name: 'Settings' });

			await settings
				.getByLabel('New folder', { exact: true })
				.fill('~/harnesses');
			await settings
				.getByRole('button', { exact: true, name: 'Add' })
				.click();
			await settings
				.getByRole('button', { name: 'Remove ~/harnesses' })
				.waitFor();
			await leaveSettings(page);

			// the panel is on its agents before one starts: what it does first is short
			if (
				!(await page
					.getByRole('button', { name: 'Start Incidents' })
					.isVisible())
			)
				await page
					.getByRole('button', { exact: true, name: 'Agents' })
					.click();
			await quick('Start Incidents');

			const running = page.getByRole('region', { name: 'Running' });

			await running.locator('[data-mood="working"]').waitFor();
			await running.getByText(/Reading|Writing/u).waitFor();
			// on its terminal too, in a corner
			await page
				.locator('[data-pane] [data-figure], section [data-figure]')
				.first()
				.waitFor();
			await shot('12-avatar-working');
			await running.locator('[data-mood="waiting"]').waitFor();
			await running.getByText('Needs you').waitFor();
			await shot('13-avatar-waiting');
			await running.locator('[data-mood="idle"]').waitFor();

			// its avatar is chosen in the form of its harness, from its menu
			await running
				.getByRole('button', { name: /Incidents/u })
				.click({ button: 'right' });
			await page.getByRole('menuitem', { name: /^Configure/u }).click();

			const form = page.getByRole('dialog', { name: /^Configure /u });

			await form.getByRole('tab', { name: 'Look' }).click();
			await form.getByRole('button', { name: /^Icon: /u }).click();

			const catalogue = page.getByRole('dialog', { name: 'Icon' });

			await catalogue
				.getByLabel('Search', { exact: true })
				.fill('reviewer');
			await catalogue
				.getByRole('button', { exact: true, name: 'Reviewer' })
				.click();
			await page.keyboard.press('Escape');
			await catalogue.waitFor({ state: 'hidden' });
			await form.getByRole('button', { name: 'Set as default' }).click();
			await page.waitForTimeout(200);
			await page.keyboard.press('Escape');
			await form.waitFor({ state: 'hidden' });
			await running.locator('[data-figure="reviewer"]').waitFor();
			await shot('14-avatar-chosen');
		},
	);

	await check(
		'the tab of an agent that needs you blinks until it is looked at',
		async () => {
			await quick('Start Incidents');

			const tabs = page.getByRole('tab');
			const agentTab = page.locator('[data-tab-id][data-active]');
			const id = await agentTab.getAttribute('data-tab-id');
			const wanted = page.locator(`[data-tab-id="${id}"]`);

			// the person looks elsewhere while the agent works
			await tabs.first().click();
			await page
				.locator(`[data-tab-id="${id}"][data-attention="waiting"]`)
				.waitFor();

			const blinks = await wanted.evaluate(
				(tab) => getComputedStyle(tab).animationName,
			);

			if (!blinks.includes('tab-attention'))
				throw new Error(`the tab does not blink: ${blinks}`);

			await shot('15-tab-attention');
			await wanted.getByRole('tab').click();
			await page
				.locator(`[data-tab-id="${id}"]:not([data-attention])`)
				.waitFor();

			// the ways of telling are in the settings; only the blink is on
			await quick('Settings: Notifications');

			const settings = page.getByRole('dialog', { name: 'Settings' });
			const isOn = (name) =>
				settings
					.getByRole('switch', { exact: true, name })
					.isChecked();

			if (
				!(await isOn('Blink the tab and the window')) ||
				(await isOn('Notice of the system')) ||
				(await isOn('Sound'))
			)
				throw new Error('the alerts do not start as they should');

			await leaveSettings(page);
		},
	);

	await check(
		'what an agent asked for is seen with its tab, and kept in the history',
		async () => {
			const bar = page.locator('footer');

			// its tab was looked at, in the check before
			await bar.getByRole('button', { name: 'No notifications' }).click();

			const panel = page.getByRole('dialog', { name: 'Notifications' });

			const needs = panel.getByRole('button', {
				name: /^Incidents needs you/u,
			});

			await needs.waitFor();
			await shot('15b-notifications');
			// a notice goes to its tab, also from the history
			await page.keyboard.press('Escape');
			await page.getByRole('tab').first().click();
			await bar.getByRole('button', { name: 'No notifications' }).click();
			await needs.click();
			await page
				.locator('[data-tab-id][data-active]')
				.getByText('Incidents')
				.first()
				.waitFor();
		},
	);

	await check(
		'the status bar switches the branch and tells what each terminal takes',
		async () => {
			const bar = page.locator('footer');

			await bar.getByRole('button', { name: /^Branch: / }).click();

			const branches = page.getByRole('dialog', { name: 'Branches' });

			await branches.getByRole('textbox').fill('feature');
			await shot('15c-branches');
			await page.keyboard.press('Enter');

			// with changes in the folder it asks first, as the git panel does
			const sure = page.getByRole('alertdialog');

			await sure.waitFor({ timeout: 3000 }).then(
				() =>
					sure.getByRole('button', { name: 'Switch branch' }).click(),
				() => undefined,
			);

			await bar
				.getByRole('button', { name: 'Branch: feature/users' })
				.waitFor();

			await bar.getByRole('button', { name: /[MG]B$/u }).click();

			const performance = page.getByRole('dialog', {
				name: 'Performance',
			});

			await performance
				.getByRole('row', { name: /Vektora .*MB/u })
				.waitFor();
			expect(
				(await performance.getByRole('row').count()) > 2,
				'no terminal is listed',
			);
			await shot('15d-performance');
			await page.keyboard.press('Escape');
			await performance.waitFor({ state: 'hidden' });
		},
	);

	await check(
		'the glass is turned off from the settings, with the switch of the kit',
		async () => {
			await quick('Settings: Tabs');

			const settings = page.getByRole('dialog', { name: 'Settings' });

			await settings
				.getByText('Tabs position', { exact: true })
				.waitFor();
			await shot('15-settings-interface');
			expect(
				(await page.evaluate(
					() => document.documentElement.dataset.material,
				)) === undefined,
				'the glass should be on at first',
			);
			expect(
				(await settings
					.getByRole('switch', { name: 'Glass effect' })
					.count()) === 0,
				'Vektora has a switch of its own for the glass again',
			);
			await goToSetting(settings, 'accessibility');

			const reduce = settings.getByRole('switch', {
				name: 'Reduce transparency',
			});

			await reduce.click();
			await applySettings(page);
			await page.waitForFunction(
				() => document.documentElement.dataset.material === 'reduced',
			);
			// it is kept by Vektora: it is still on once the settings are opened again
			await leaveSettings(page);
			await quick('Settings: Tabs');
			await goToSetting(settings, 'accessibility');
			expect(await reduce.isChecked(), 'the choice was not kept');
			expect(
				(await page.evaluate(
					() => document.documentElement.dataset.material,
				)) === 'reduced',
				'the glass came back',
			);
			await page.keyboard.press('Escape');
		},
	);

	await check('nothing overflows the window', async () => {
		const overflow = await page.evaluate(() => ({
			x: document.documentElement.scrollWidth - innerWidth,
			y: document.documentElement.scrollHeight - innerHeight,
		}));

		expect(overflow.x <= 0 && overflow.y <= 0, JSON.stringify(overflow));
	});
	await check(
		'a secret is kept, and its value is shown nowhere',
		async () => {
			const value = 'never-shown-9f8e7d6c';

			await page.keyboard.press('Escape');
			await page
				.getByRole('button', { exact: true, name: 'Settings' })
				.click();

			const dialog = page.getByRole('dialog', { name: 'Settings' });

			await goToSetting(dialog, 'variables/secrets');
			await dialog.getByText('API_TOKEN', { exact: true }).waitFor();
			await dialog.getByRole('button', { name: 'Add secret' }).click();

			const form = page.getByRole('dialog', { name: 'New secret' });

			// what is wrong is said, and nothing is kept
			await form.getByLabel('Name').fill('BILLING_KEY');
			await form.getByLabel('Value').fill(value);
			await form.getByLabel('Allowed hosts').fill('*.com');
			await form.getByRole('button', { name: 'Save' }).click();
			await form.getByText('A host is a name').waitFor();
			await form.getByLabel('Allowed hosts').fill('billing.example.com');
			await form.getByRole('button', { name: 'Save' }).click();
			await form.waitFor({ state: 'hidden' });
			await dialog.getByText('BILLING_KEY', { exact: true }).waitFor();
			await dialog.getByText('billing.example.com').waitFor();
			await shot('20-secrets');

			// editing it shows no value to read
			await dialog
				.getByRole('button', { name: 'Edit BILLING_KEY' })
				.click();

			const edit = page.getByRole('dialog', { name: 'Edit BILLING_KEY' });

			if ((await edit.getByLabel('Value').inputValue()) !== '')
				throw new Error('the value came back to the form');
			if ((await page.content()).includes(value))
				throw new Error('the value is in the page');

			await page.keyboard.press('Escape');
			await edit.waitFor({ state: 'hidden' });
			await dialog
				.getByRole('button', { name: 'Delete BILLING_KEY' })
				.click();
			await page
				.getByRole('alertdialog')
				.getByRole('button', { name: 'Delete' })
				.click();
			await dialog
				.getByText('BILLING_KEY', { exact: true })
				.waitFor({ state: 'detached' });
			await page.keyboard.press('Escape');
		},
	);
	await check(
		'an environment is kept with its values, put in use and deleted',
		async () => {
			const dialog = page.getByRole('dialog', { name: 'Settings' });

			// the settings may still be open from the check before
			if (!(await dialog.isVisible()))
				await page
					.getByRole('button', { exact: true, name: 'Settings' })
					.click();

			await goToSetting(dialog, 'variables/environments');
			await dialog.getByRole('button', { name: 'Edit qa' }).waitFor();
			await dialog
				.getByRole('button', { name: 'Add environment' })
				.click();

			const form = page.getByRole('dialog', { name: 'New environment' });

			// what is wrong is said, and nothing is kept
			// by its field: the values have names of their own
			const name = form.locator('input[name="name"]');
			const save = form.getByRole('button', { name: 'Save' });
			const secret = 'never-shown-in-env-1';

			await name.fill('dev');
			await form.getByLabel('Name of value 1').fill('host');
			await form.getByLabel('Value of host').fill('api.example.com');
			await save.click();
			await form.getByText('already an environment').waitFor();
			await name.fill('prod');

			// a value marked as a secret needs where it may go, and a value to hide
			await form.getByRole('button', { name: 'Add value' }).click();
			await form.getByLabel('Name of value 2').fill('token');
			await form.getByLabel('Value of token').fill('short');
			await form
				.getByRole('switch', { name: 'Keep token as a secret' })
				.click();

			if ((await form.getByLabel('Value of token').inputValue()) !== '')
				throw new Error('what was typed in the open stays when hidden');

			await form.getByLabel('Value of token').fill('short');
			await save.click();
			await form.getByText('at least one host').waitFor();
			await form
				.getByLabel('Allowed hosts of token')
				.fill('api.example.com');
			await save.click();
			await form.getByText('at least 8 characters').waitFor();
			await form.getByLabel('Value of token').fill(secret);
			await shot('22-environment-values');
			await save.click();
			await form.waitFor({ state: 'hidden' });
			await dialog.getByText('2 values').waitFor();

			// kept, its value is nowhere: not in the form, not in the page
			await dialog.getByRole('button', { name: 'Edit prod' }).click();

			const again = page.getByRole('dialog', { name: 'Edit prod' });
			const kept = again.getByLabel('Value of token');

			if (
				(await kept.inputValue()) !== '' ||
				(await kept.getAttribute('type')) !== 'password'
			)
				throw new Error('the value of a secret is in its form');
			if ((await page.content()).includes(secret))
				throw new Error('the value of a secret is in the page');
			if (
				!(await again
					.getByRole('switch', { name: 'Keep token as a secret' })
					.isChecked()) ||
				(await again
					.getByRole('switch', { name: 'Give token to commands' })
					.isChecked())
			)
				throw new Error('a secret is not kept as it was marked');

			await again.getByRole('button', { name: 'Cancel' }).click();
			await again.waitFor({ state: 'hidden' });

			// it is a secret of its environment, not one of the list of the others
			if (
				await dialog
					.getByRole('button', { name: /PROD_TOKEN/u })
					.count()
			)
				throw new Error('a value of an environment is listed apart');

			const inUse = dialog.getByRole('combobox', {
				name: 'Environment in use',
			});

			await inUse.selectOption('prod');
			await shot('22-variables-and-secrets');

			// with the one in use gone, none is in use
			await dialog.getByRole('button', { name: 'Delete prod' }).click();
			await page
				.getByRole('alertdialog')
				.getByRole('button', { name: 'Delete' })
				.click();
			await dialog
				.getByRole('button', { name: 'Edit prod' })
				.waitFor({ state: 'detached' });

			if ((await inUse.inputValue()) !== '')
				throw new Error('an environment that is gone is still in use');

			await page.keyboard.press('Escape');
		},
	);
	await check(
		'a task is written, kept off, run on request and read in the history',
		async () => {
			const dialog = page.getByRole('dialog', { name: 'Settings' });

			if (!(await dialog.isVisible()))
				await page
					.getByRole('button', { exact: true, name: 'Settings' })
					.click();

			await goToSetting(dialog, 'tasks');
			// each run spends tokens: the page says so before anything else
			await dialog
				.getByText('spends tokens of your subscription')
				.waitFor();
			await dialog
				.getByRole('button', { name: 'Edit Morning incidents' })
				.waitFor();
			await dialog.getByRole('button', { name: 'Add task' }).click();

			const form = page.getByRole('dialog', { name: 'New task' });

			await form.getByLabel('Name').fill('Nightly reviews');
			await form
				.getByRole('combobox', { name: 'Harness' })
				.selectOption({ label: 'Reviews' });
			await form.getByLabel('What to tell the agent').fill('/review 42');
			// a schedule that cannot be read is said, and nothing is kept
			await form
				.getByRole('combobox', { name: 'When' })
				.selectOption('custom');
			await form.getByLabel('Cron expression').fill('0 22 * *');
			await form.getByRole('button', { name: 'Save' }).click();
			await form
				.getByRole('alert')
				.getByText('A schedule has five fields')
				.waitFor();
			await form.getByLabel('Cron expression').fill('0 22 * * *');
			await form.getByText('Next:').waitFor();
			await form.getByRole('button', { name: 'Save' }).click();
			await form.waitFor({ state: 'hidden' });

			// a new task does not follow its schedule until it is turned on
			const follows = dialog.getByRole('switch', {
				name: 'Follow the schedule of Nightly reviews',
			});

			if (await follows.isChecked()) throw new Error('a new task was on');

			await shot('23-tasks');
			// it is run by its schedule once it is kept
			await applySettings(page);
			await dialog
				.getByRole('button', { name: 'Run Nightly reviews now' })
				.click();

			// a run is asked for twice: it spends tokens
			const sure = page.getByRole('alertdialog');

			await sure.getByText('spends tokens').waitFor();
			await sure.getByRole('button', { name: 'Run now' }).click();

			const history = page.getByRole('dialog', {
				name: 'History of the tasks',
			});
			const run = history.getByRole('region', {
				name: 'Run Nightly reviews now',
			});

			await run.getByText('Done', { exact: true }).waitFor();
			await run.getByText('Told «/review 42»').waitFor();
			// a run that was missed says so, and that it was not run late
			await history
				.getByRole('button', { name: /Morning incidents.*Missed/u })
				.click();
			await history.getByText('It was due 2 times').waitFor();
			await shot('24-task-history');
			await history
				.getByRole('button', { name: 'Close the history' })
				.click();
			await history.waitFor({ state: 'hidden' });
			await dialog
				.getByRole('button', { name: 'Delete Nightly reviews' })
				.click();
			await page
				.getByRole('alertdialog')
				.getByRole('button', { name: 'Delete' })
				.click();
			await dialog
				.getByRole('button', { name: 'Edit Nightly reviews' })
				.waitFor({ state: 'detached' });
			await leaveSettings(page);
		},
	);

	await check(
		'a run that ended is gone on with in a tab of its own',
		async () => {
			// what the check before left open is closed first: the question it
			// answered goes away, then the settings under it
			await page.getByRole('alertdialog').waitFor({ state: 'hidden' });

			const settings = page.getByRole('dialog', { name: 'Settings' });

			// the key goes to the dialog itself: what had the focus may be gone
			if (await settings.isVisible()) await settings.press('Escape');

			await settings.waitFor({ state: 'hidden' });

			const tabs = await page.locator('[data-tab-id]').count();

			await quick('Task history');

			const history = page.getByRole('dialog', {
				name: 'History of the tasks',
			});

			// a run that never started has nothing to go on with
			await history
				.getByRole('button', { name: /Morning incidents.*Missed/u })
				.click();

			if (
				await history
					.getByRole('button', { name: 'Continue in a terminal' })
					.count()
			)
				throw new Error('a missed run offers to be continued');

			await history
				.getByRole('button', { name: /Morning incidents.*Done/u })
				.click();
			await history
				.getByRole('button', { name: 'Continue in a terminal' })
				.click();
			await history.waitFor({ state: 'hidden' });

			if ((await page.locator('[data-tab-id]').count()) !== tabs + 1)
				throw new Error('the session has no tab of its own');

			await shot('25-run-continued');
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
