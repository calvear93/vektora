#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the shell
 * profiles: they are put in order by dragging, with the keyboard and from a menu, the
 * default one stays the default, and each has the icon of what it runs. The core is
 * imitated (src/app/ipc/ipc.browser.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/profiles-check.mjs [--shots <dir>]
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
	const settings = page.getByRole('dialog', { name: 'Settings' });
	// changes that come one right after another are written together, a moment later
	const kept = async () => {
		await applySettings(page);
		await page.waitForTimeout(350);

		return page.evaluate(() => globalThis.__vektoraConfig());
	};
	const same = (one, other, message) =>
		expect(
			JSON.stringify(one) === JSON.stringify(other),
			`${message}: ${JSON.stringify(one)}`,
		);
	const category = async (name) => {
		if (!(await settings.isVisible()))
			await page
				.getByRole('button', { exact: true, name: 'Settings' })
				.click();
		await goToSetting(settings, name);
	};
	const closeSettings = async () => {
		await leaveSettings(page);
	};
	/** Drags with the pointer, in steps, as a hand does. */
	const drag = async (from, to, edge) => {
		const start = await from.boundingBox();
		const end = await to.boundingBox();
		const x = start.x + start.width / 2;

		await page.mouse.move(x, start.y + start.height / 2);
		await page.mouse.down();
		await page.mouse.move(x, end.y + end.height * edge, { steps: 12 });
		await page.mouse.up();
	};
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

	const order = () =>
		settings
			.locator('[data-sort-id]')
			.evaluateAll((all) => all.map((one) => one.dataset.sortId));
	const row = (id) => settings.locator(`[data-sort-id="${id}"]`);
	const grip = (id) => row(id).locator('[data-sort-handle]');
	const addProfile = async (name, command, args = '') => {
		await settings.getByRole('button', { name: 'Add profile' }).click();

		const form = page.getByRole('dialog', { name: 'New profile' });

		await form.getByLabel(/^Name/u).fill(name);
		await form.getByLabel(/^Command/u).fill(command);
		await form.getByLabel(/^Arguments/u).fill(args);
		await form.getByRole('button', { name: 'Save' }).click();
		await form.waitFor({ state: 'hidden' });
	};
	const PROGRAMS = [
		['Windows PowerShell', 'powershell.exe', '', 'powershell'],
		[
			'Git Bash',
			'C:/Program Files/Git/bin/bash.exe',
			'--login',
			'git-bash',
		],
		['WSL', 'wsl.exe', '', 'wsl'],
		['Ubuntu', 'wsl.exe', '-d\nUbuntu', 'ubuntu'],
		['Debian', 'wsl.exe', '-d\nDebian', 'debian'],
		['Bash', 'bash', '', 'bash'],
		['Zsh', 'zsh', '', 'zsh'],
		['Fish', 'fish', '', 'fish'],
		['Nushell', 'nu', '', 'nu'],
		['Python', 'python', '', 'python'],
		['Node', 'node', '', 'node'],
		['SSH', 'ssh', 'host', 'ssh'],
		// the app has no drawing for it: the system gives its icon
		['My tool', 'C:/tools/mine.exe', '', 'system'],
	];

	await check('each profile has the icon of what it runs', async () => {
		await category('shells');
		for (const [name, command, args] of PROGRAMS)
			await addProfile(name, command, args);

		const programs = () =>
			settings
				.locator('[data-sort-id] [data-program]')
				.evaluateAll((all) => all.map((one) => one.dataset.program));

		// they are more than ten: eight to a page
		await row('nushell').waitFor({ state: 'detached' });

		const drawn = await programs();

		await settings.getByRole('button', { name: 'Next page' }).click();
		// its icon is of the system, which is asked once the profile is kept
		await kept();
		await row('my-tool').locator('[data-program="system"]').waitFor();
		drawn.push(...(await programs()));

		same(
			drawn,
			['pwsh', 'cmd', ...PROGRAMS.map(([, , , program]) => program)],
			'the icons are',
		);
		await row('nushell').scrollIntoViewIfNeeded();
		await shot('01-icons');
		await theme('dark');
		await shot('02-icons-dark');
		await theme('light');
		await settings.getByRole('button', { name: 'Previous page' }).click();
		await row('pwsh').waitFor();
	});

	await check('a profile is dragged to another place', async () => {
		await row('pwsh').scrollIntoViewIfNeeded();
		await drag(grip('git-bash'), row('pwsh'), 0.1);
		same(
			(await order()).slice(0, 4),
			['git-bash', 'pwsh', 'cmd', 'windows-powershell'],
			'the order is',
		);
		// past its middle, and nearer to it than to the next one, which may be taller
		await drag(grip('git-bash'), row('cmd'), 0.7);
		same(
			(await order()).slice(0, 3),
			['pwsh', 'cmd', 'git-bash'],
			'dragged down, the order is',
		);
	});

	await check('the arrows move it, and the focus stays on it', async () => {
		await grip('git-bash').focus();
		await page.keyboard.press('ArrowUp');
		await page.keyboard.press('ArrowUp');
		same(
			(await order()).slice(0, 3),
			['git-bash', 'pwsh', 'cmd'],
			'the order is',
		);
		expect(
			await grip('git-bash').evaluate(
				(node) => node === document.activeElement,
			),
			'the focus was lost',
		);
		await shot('03-ordered');
	});

	await check('the default profile stays the default', async () => {
		const config = await kept();

		expect(
			config.terminal.defaultShell === 'pwsh' &&
				config.shellOrder[0] === 'git-bash' &&
				config.shells[0].id === 'git-bash',
			`it is ${config.terminal.defaultShell}, ${config.shellOrder}`,
		);
		await row('pwsh').getByText('Default', { exact: true }).waitFor();
	});

	await check(
		'a chosen icon goes before the one of the program',
		async () => {
			await row('cmd').getByRole('button', { name: 'Edit' }).click();

			const form = page.getByRole('dialog', { name: 'Edit profile' });

			await form.locator('[data-program="cmd"]').waitFor();
			await shot('04-profile-dialog');
			await form.getByRole('button', { name: /^Tab icon: / }).click();
			await form.getByPlaceholder('Search').fill('star');
			await form
				.getByRole('button', { exact: true, name: 'Star' })
				.click();
			await page.keyboard.press('Escape');
			await form.getByRole('button', { name: 'Save' }).click();
			await form.waitFor({ state: 'hidden' });
			expect(
				(await row('cmd').locator('[data-program]').count()) === 0,
				'it still has the drawing of the program',
			);
			await closeSettings();
		},
	);

	await check('the menu and the tabs follow', async () => {
		await shot('05-home');
		await page.getByRole('button', { name: 'Choose what to open' }).click();
		same(
			(await page.getByRole('menuitem').allTextContents()).slice(0, 3),
			['Git Bash', 'PowerShell', 'Command Prompt'],
			'the menu lists',
		);
		await shot('06-menu');
		await page
			.getByRole('group', { name: 'Terminal' })
			.getByRole('menuitem', { name: /^Show \d+ more/u })
			.click();
		await page.getByRole('menuitem', { name: 'Ubuntu' }).click();
		// the icon of a terminal is not drawn unless it is asked for
		await page
			.locator('[data-tab-id] [data-program="ubuntu"]')
			.waitFor({ state: 'attached' });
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
