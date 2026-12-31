// @ts-check
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the search of the
 * title bar: what it offers, its chips and prefixes, and where each kind of result
 * goes. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/omnisearch-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { goToSetting, leaveSettings } from './start.lib.mjs';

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

/** Leaves the page ready for the next check. */
let clear = async () => {};

const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		// the next one starts with the search closed
		await clear().catch(() => undefined);
		results.push({
			error: String(error).split('\n').slice(0, 14).join(' / '),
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
	page.setDefaultTimeout(5000);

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

	const trigger = page.getByRole('button', {
		name: 'Search or run a command',
	});
	const field = page.getByRole('combobox', { name: 'Search' });
	// the ones of the search: a list to choose from has its own
	const options = page.getByRole('listbox').getByRole('option');
	const option = (/** @type {RegExp | string} */ name) =>
		page.getByRole('option', { name }).first();
	const active = () =>
		page.locator('[role="option"][aria-selected="true"]').innerText();
	const chip = (/** @type {string} */ name) =>
		page
			.getByRole('group', { name: 'Search in' })
			.getByRole('button', { name });
	const search = async (/** @type {string} */ text) => {
		await page.keyboard.press('Control+Shift+K');
		await field.fill(text);
	};
	const closed = () => field.waitFor({ state: 'detached' });

	clear = async () => {
		if ((await field.count()) > 0) await page.keyboard.press('Escape');
	};
	const agents = () =>
		page.getByRole('tab').filter({ hasText: 'Incidents' }).count();

	await page.goto(url, { waitUntil: 'networkidle' });
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await page.locator('[data-pane] .xterm').first().waitFor();

	await check('it opens over the bar, with little in it', async () => {
		await page.locator('[data-pane] .xterm').first().click();

		const rest = await trigger.boundingBox();

		await trigger.click();
		await option(/^Split terminal/u).waitFor();

		const panel = await page
			.getByRole('search', { name: 'Search or run a command' })
			.boundingBox();

		expect(rest && rest.width > 500, `the bar is narrow: ${rest?.width}`);
		expect(
			rest && panel && Math.abs(panel.y - rest.y) < 2,
			'it is not over the bar',
		);
		expect((await options.count()) <= 10, 'it offers too much');
		await shot('01-empty');
	});

	await check('closed, the keyboard goes back to the terminal', async () => {
		await page.keyboard.press('Escape');
		await closed();
		expect(
			await page.evaluate(() =>
				Boolean(document.activeElement?.closest('.xterm')),
			),
			'the terminal has not the keyboard',
		);
	});

	await check('a mixed search is grouped, best first', async () => {
		await search('api');
		await option(/schema|README|routes|health|users/u).waitFor();
		await shot('02-mixed');

		const box = await page.getByRole('search').first().boundingBox();

		expect(box && box.x >= 0 && box.x + box.width <= 1240, 'it goes out');
		await page.keyboard.press('Escape');
		await closed();
	});

	await check('each prefix narrows it, and goes from the text', async () => {
		for (const [prefix, name] of [
			['>', 'Commands'],
			['@', 'Agents'],
			['#', 'Git'],
			['%', 'Text'],
		]) {
			await search(prefix);
			expect(
				(await chip(name).getAttribute('aria-pressed')) === 'true',
				`${prefix} does not narrow to ${name}`,
			);
			expect((await field.inputValue()) === '', `${prefix} stays`);
			await shot(`03-${name.toLowerCase()}`);
			// Backspace with nothing typed goes back to everything
			await page.keyboard.press('Backspace');
			expect(
				(await chip('All').getAttribute('aria-pressed')) === 'true',
				'it does not go back to everything',
			);
			await page.keyboard.press('Escape');
			await closed();
		}
	});

	await check('the chips go around with Tab, and with a press', async () => {
		await search('');
		await page.keyboard.press('Tab');
		expect(
			(await chip('Open').getAttribute('aria-pressed')) === 'true',
			'Tab does not go to the next chip',
		);
		await page.keyboard.press('Shift+Tab');
		await page.keyboard.press('Shift+Tab');
		expect(
			(await chip('Git').getAttribute('aria-pressed')) === 'true',
			'Shift+Tab does not go around',
		);
		await chip('Settings').click();
		await page.keyboard.type('font');
		await option(/^Font/u).waitFor();
		await shot('04-settings');
		await page.keyboard.press('Escape');
		await closed();
	});

	await check('? shows the prefixes, and one is chosen', async () => {
		await search('?');
		expect((await options.count()) === 5, 'the prefixes are not five');
		await shot('05-help');
		await option('Branches and commits').click();
		expect(
			(await chip('Git').getAttribute('aria-pressed')) === 'true',
			'the prefix is not taken',
		);
		await page.keyboard.press('Escape');
		await closed();
	});

	// the harnesses of the preview are there once it has a folder of them
	await page.getByRole('button', { name: 'Add a folder' }).click();
	await page.getByText('Incidents', { exact: true }).first().waitFor();

	await check(
		'a harness starts an agent; with one open, it is gone to',
		async () => {
			await search('incidents');
			expect(
				(await active()).startsWith('Start Incidents'),
				`the first is ${await active()}`,
			);
			await page.keyboard.press('Enter');
			await closed();
			await page.waitForFunction(
				() =>
					[...document.querySelectorAll('[role="tab"]')].filter(
						(tab) => tab.textContent?.includes('Incidents'),
					).length === 1,
			);

			// away from it, its name goes back to it and starts nothing
			await page.getByRole('tab').first().click();
			await search('incidents');
			await option(/^Start another Incidents/u).waitFor();
			await shot('06-open-agent');
			expect(
				(await active()).includes('Agent'),
				`the first is ${await active()}`,
			);
			await page.keyboard.press('Enter');
			await closed();
			await page.waitForTimeout(200);
			expect((await agents()) === 1, 'another one was started');
			expect(
				(await page
					.getByRole('tab')
					.filter({ hasText: 'Incidents' })
					.getAttribute('aria-selected')) === 'true',
				'it did not go to the agent',
			);

			await search('incidents');
			await page.keyboard.press('Control+Enter');
			await closed();
			await page.waitForTimeout(400);
			expect((await agents()) === 2, 'Ctrl+Enter started none');
		},
	);

	await check('a command of a harness is found with /', async () => {
		await search('/');
		await option(/^\//u).waitFor();
		expect((await field.inputValue()) === '/', 'the / was taken away');

		const names = await page
			.getByRole('search')
			.getByRole('option')
			.allInnerTexts();

		expect(
			names.every((name) => name.startsWith('/')),
			`there is something else: ${names.join(' | ')}`,
		);
		await page.keyboard.press('Escape');
		await closed();
	});

	await check('what a terminal says is found and marked', async () => {
		await search('%browser preview');
		await option(/In a terminal/u).waitFor();
		// the pointer rests on a tab: its card does not cover the results
		await page.waitForTimeout(900);
		expect(
			await page.getByRole('tab').first().isVisible(),
			'the tabs are gone',
		);
		expect(
			!(await page.locator('[data-tab-card]').first().isVisible()),
			'the card of a tab is over the search',
		);
		await shot('07-terminal-text');
		await option(/In a terminal/u).click();
		await closed();
		await page.locator('[data-pane][data-active] .xterm').waitFor();
	});

	await check('a line of a file opens it there', async () => {
		await search('read one user');
		// among everything it is not looked for: a row says where to
		await option(/^Look inside the files/u).click();
		await option(/README\.md:/u).waitFor();
		await shot('08-file-text');
		await option(/README\.md:/u).click();
		await closed();

		// the page gives way to its text, and the keyboard is on the line
		await page
			.locator('.cm-activeLine')
			.filter({ hasText: 'read one user' })
			.waitFor();
		await shot('09-line');
	});

	const pressed = async (/** @type {string} */ name) =>
		(await chip(name).getAttribute('aria-pressed')) === 'true';
	/** Gives the keyboard to the terminal, once the rail of the tabs is out of the way. */
	const toTerminal = async () => {
		await page.mouse.move(700, 500);
		await page.waitForTimeout(400);
		await page.mouse.click(700, 500);
		await page.waitForFunction(() =>
			Boolean(document.activeElement?.closest('.xterm')),
		);
	};

	await check('each shortcut opens it on its own filter', async () => {
		await page.getByRole('tab').first().click();
		await toTerminal();
		for (const [keys, name] of [
			['Control+p', 'Files'],
			['Control+Shift+P', 'Commands'],
			['Control+Shift+F', 'Text'],
			['Control+Alt+i', 'Agents'],
			['Control+r', 'Recent'],
		]) {
			await page.keyboard.press(keys);
			await field.waitFor();
			expect(await pressed(name), `${keys} is not on ${name}`);
			// again, it closes
			await page.keyboard.press(keys);
			await closed();
		}
		// with it open, another one takes it there
		await page.keyboard.press('Control+r');
		await page.keyboard.press('Control+p');
		expect(await pressed('Files'), 'it did not change');
		await page.keyboard.press('Escape');
		await closed();
	});

	const kept = () =>
		page.evaluate(() =>
			JSON.parse(localStorage.getItem('vektora.recent-places') ?? '[]'),
		);

	await check('the last folders open as they were, or not', async () => {
		await page.keyboard.press('Control+r');
		await option(/^Incidents/u).waitFor();
		expect(
			(await option(/^Incidents/u).innerText()).includes('Agent'),
			'it is not told as an agent',
		);
		await shot('recent');

		const before = await agents();

		await field.fill('incidents');
		await page.keyboard.press('Enter');
		await closed();
		await page.waitForTimeout(500);
		expect((await agents()) === before + 1, 'the agent did not open');

		const count = await tabs().count();

		await page.keyboard.press('Control+r');
		await field.fill('incidents');
		await page.keyboard.press('Control+Enter');
		await closed();
		await page.waitForTimeout(500);
		expect((await tabs().count()) === count + 1, 'no terminal opened');
		expect(
			(await kept())[0].kind === 'terminal',
			`it was not noted: ${JSON.stringify(await kept())}`,
		);
	});

	await check('one is taken out, by its key and its button', async () => {
		await page.evaluate(() => {
			const places = ['a', 'b', 'gone'].map((name) => ({
				kind: 'terminal',
				path: `~/projects/${name}`,
			}));

			localStorage.setItem(
				'vektora.recent-places',
				JSON.stringify(places),
			);
			// as another window would have it
			window.dispatchEvent(
				new StorageEvent('storage', {
					key: 'vektora.recent-places',
					newValue: JSON.stringify(places),
					storageArea: localStorage,
				}),
			);
		});
		await page.keyboard.press('Control+r');
		expect((await options.count()) === 3, 'they are not three');
		await page.keyboard.press('Delete');
		await page.waitForTimeout(100);
		expect((await options.count()) === 2, 'Delete took none');
		expect((await active()).startsWith('b'), `on ${await active()}`);
		// with something after the caret, it is of the text
		await field.fill('b');
		await page.keyboard.press('Home');
		await page.keyboard.press('Delete');
		expect((await field.inputValue()) === '', 'the text was not edited');
		expect((await options.count()) === 2, 'it took a folder');
		await option(/^b/u).hover();
		await page
			.getByRole('button', { name: 'Remove from recent: b' })
			.click();
		await page.waitForTimeout(100);
		expect((await options.count()) === 1, 'the button took none');
		expect(await field.isVisible(), 'the button chose the row');
	});

	await check('one that is gone says so, and is taken out', async () => {
		const count = await tabs().count();

		await page.keyboard.press('Enter');
		await closed();
		await page.getByText('gone could not be opened').waitFor();
		expect((await tabs().count()) === count, 'a tab opened');
		await shot('recent-gone');
		await page.getByRole('button', { name: 'Remove from recent' }).click();
		await page.waitForTimeout(100);
		expect((await kept()).length === 0, 'it is still there');
		await page.keyboard.press('Control+r');
		await page.getByText('The folders you open will be here.').waitFor();
		await page.keyboard.press('Escape');
		await closed();
	});

	await check('set so, Ctrl+R is of the shell in a terminal', async () => {
		await page.evaluate(() => {
			globalThis.__stays = true;
		});
		await page.keyboard.press('Control+,');

		const settings = page.getByRole('dialog', { name: 'Settings' });

		await goToSetting(settings, 'keyboard/find');
		await settings
			.getByRole('switch', { name: /^Open recent folders/u })
			.click();
		await shot('recent-setting');
		await leaveSettings(page);
		await page.getByRole('tab').first().click();
		await toTerminal();
		await page.evaluate(() => {
			globalThis.__vektoraTyped = [];
		});
		await page.keyboard.press('Control+r');
		await page.waitForTimeout(300);
		expect((await field.count()) === 0, 'the app took it');
		expect(
			await page.evaluate(() =>
				globalThis.__vektoraTyped.includes('\u0012'),
			),
			'it did not reach the shell',
		);
		// out of it, it is still of the app
		await page.getByRole('tab').first().focus();
		await page.keyboard.press('Control+r');
		await field.waitFor();
		await page.keyboard.press('Escape');
		await closed();
		expect(
			await page.evaluate(() => globalThis.__stays === true),
			'the page was loaded again',
		);
	});

	await check(
		'an option of the settings is gone to, and marked',
		async () => {
			await search('scrollback');
			await page.keyboard.press('Enter');

			const marked = page.locator('[data-found]');

			await marked.waitFor();
			expect(
				/** @type {string} */ (
					await marked.getAttribute('data-setting')
				).length > 0,
				'it has no name',
			);
			expect(
				await marked.evaluate((element) => {
					const { bottom, top } = element.getBoundingClientRect();

					return top >= 0 && bottom <= window.innerHeight;
				}),
				'it is out of sight',
			);
			await shot('10-setting');
			await page.keyboard.press('Escape');
			await marked.waitFor({ state: 'detached' });
		},
	);

	await check('a commit opens the history on it', async () => {
		await search('#list the sessions');
		await option(/^feat\(api\)/u).click();
		await page
			.getByRole('complementary', { name: /^Commit a1b2c3d/u })
			.waitFor();
		await shot('11-commit');
		await page.getByRole('tab').first().click();
	});

	await check('a file opens beside with Ctrl+Enter', async () => {
		await page.getByRole('tab').first().click();

		const before = await page.locator('[data-pane-frame]').count();

		await page.keyboard.press('Control+P');
		await field.fill('api rou');
		await option(/^routes\.ts/u).waitFor();
		await page.keyboard.press('Control+Enter');
		await closed();
		await page.waitForFunction(
			(count) =>
				document.querySelectorAll('[data-pane-frame]').length > count,
			before,
		);
	});

	await check('a press outside closes it', async () => {
		await search('api');
		await page.mouse.click(20, 760);
		await closed();
	});

	await check('what was chosen last is offered', async () => {
		await search('');
		await page.getByRole('group', { name: 'Recent' }).waitFor();
		await shot('12-recent');
		await page.keyboard.press('Escape');
		await closed();
	});

	await check(
		'a task of the project says what it runs, and then runs',
		async () => {
			await search('Task: Watch');
			await option(/Task: Watch/u).click();

			const dialog = page.getByRole('alertdialog');

			await dialog.waitFor();

			const told = await dialog.innerText();

			// the usual shell of the preview, its arguments kept whole
			expect(
				/MODE=demo/u.test(told) &&
					/bun run ['"]watch all['"]/u.test(told),
				`the dialog does not say what runs: ${told}`,
			);
			await shot('06-project-task');

			const before = await page.getByRole('tab').count();

			await dialog.getByRole('button', { name: 'Run' }).click();
			await page.getByRole('tab', { name: /Watch/u }).waitFor();
			expect(
				(await page.getByRole('tab').count()) === before + 1,
				'it did not open a terminal of its own',
			);
			// as it was, for what follows
			await page.keyboard.press('Control+Shift+W');
			await page
				.getByRole('tab', { name: /Watch/u })
				.waitFor({ state: 'hidden' });
		},
	);

	await check('in a small window, dark, it stays inside', async () => {
		await page.emulateMedia({ colorScheme: 'dark' });
		await page.setViewportSize({ height: 600, width: 900 });
		await search('in');
		await options.first().waitFor();
		await shot('13-small-dark');

		const box = await page.getByRole('search').first().boundingBox();

		expect(
			box &&
				box.x >= 0 &&
				box.x + box.width <= 900 &&
				box.y + box.height <= 600,
			'it goes out of the window',
		);

		// the window can still be dragged by the bar
		await page.keyboard.press('Escape');
		await closed();
		expect(
			await page
				.locator('header [data-tauri-drag-region]')
				.evaluateAll((parts) =>
					parts.some(
						(part) => part.getBoundingClientRect().width > 12,
					),
				),
			'there is nowhere to drag the window from',
		);
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
