#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what Claude does in
 * the app from a terminal: files and changes go beside it without taking the keyboard,
 * what is in another tab is pointed out, a command runs in a terminal that is seen, an
 * agent is not written to, and all of it is written down. The person is asked by the
 * core: here the cards are checked, and `claude-work-real-check` has the whole way.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/claude-drive-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { leaveSettings, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const url = process.env.VEKTORA_URL ?? 'http://localhost:1420/';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};
const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

const open = async (look = {}) => {
	const context = await browser.newContext({
		reducedMotion: look.reducedMotion,
		viewport: { height: look.height ?? 780, width: look.width ?? 1280 },
	});

	await context.addInitScript(
		([theme, density, locale]) => {
			localStorage.setItem('ui.theme', theme);
			localStorage.setItem('ui.density', density);
			localStorage.setItem('ui.locale', locale);
		},
		[
			look.theme ?? 'dark',
			look.density ?? 'default',
			look.locale ?? 'en-US',
		],
	);

	const page = await context.newPage();

	page.setDefaultTimeout(5000);
	page.on('pageerror', (error) => problems.push(String(error)));
	page.on('console', (message) => {
		if (message.type() === 'error') problems.push(message.text());
	});
	await page.goto(url + (look.query ?? ''), { waitUntil: 'load' });
	await startTerminal(page);
	await page.locator('[data-pane]').first().waitFor();

	return page;
};
const shot = async (page, name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};
/** The panes on show, by their ids. */
const panes = (page) =>
	page
		.locator('[data-pane-frame]:visible')
		.evaluateAll((all) => all.map((one) => one.dataset.paneFrame));
/** Has Claude do something from a terminal, the first one, as the core asks for it. */
const act = async (page, name, input = {}, more = {}) =>
	page.evaluate((todo) => globalThis.__vektoraDo(todo), {
		input,
		name,
		paneId: page.own,
		...more,
	});
const done = async (page, name, input, more) => {
	const told = await act(page, name, input, more);

	expect(!told.error, `${name}: ${told.error}`);

	return told;
};
const refused = async (page, name, input, more) => {
	const told = await act(page, name, input, more);

	expect(told.error, `${name} was done: ${told.text}`);

	return told.error;
};
const keyboard = (page) =>
	page.evaluate(
		() =>
			document.activeElement?.closest('[data-pane-frame]')?.dataset
				.paneFrame,
	);
const list = async (page) => JSON.parse((await done(page, 'list_open')).text);
/** Long enough after the last key for the person not to be writing. */
const rests = (page) => page.waitForTimeout(4100);

const checks = {
	'a file goes beside, at its lines, with the keyboard where it was': async (
		page,
	) => {
		const [own] = await panes(page);

		await page.locator('[data-pane]').first().click();
		await done(page, 'open_file', {
			end_line: 4,
			line: 2,
			path: 'src/api/routes.ts',
		});
		await page.locator('.cm-content').waitFor();

		const both = await panes(page);

		expect(both.length === 2, `there are ${both.length} panes`);
		expect((await keyboard(page)) === own, 'the keyboard went away');
		await page.locator('.cm-selectionBackground').first().waitFor();
		await shot(page, 'file');
		// the next one takes its place
		await done(page, 'open_file', { path: 'README.md' });
		await page.waitForTimeout(400);
		expect((await panes(page)).length === 2, 'each file has a pane');
		expect((await keyboard(page)) === own, 'the second took the keyboard');
		await refused(page, 'open_file', { path: '.env' });
	},
	'changes go beside, and only of what changed': async (page) => {
		const [own] = await panes(page);

		await page.locator('[data-pane]').first().click();
		await refused(page, 'show_changes', { path: 'nothing.ts' });
		await done(page, 'show_changes', { path: 'src/api/routes.ts' });
		await page.waitForTimeout(600);
		expect(
			(await panes(page)).includes('diff'),
			'the changes are not on show',
		);
		expect((await keyboard(page)) === own, 'the keyboard went away');
		await shot(page, 'changes');
		await done(page, 'show_changes');
		await page.locator('[data-open] [data-view="git"]').waitFor();
	},
	'what is in another tab is pointed out while the person writes': async (
		page,
	) => {
		const [first] = await panes(page);

		await page.keyboard.press('Control+Shift+T');
		await page.waitForFunction(
			(id) => !document.querySelector(`[data-pane-frame="${id}"]`),
			first,
		);

		const [second] = await panes(page);
		const from = { paneId: first };

		// it is behind: what it shows waits there
		await done(page, 'open_file', { path: 'README.md' }, from);
		await done(page, 'go_to_tab', { tab: first.slice(0, 8) }, from);
		await rests(page);
		await done(page, 'go_to_tab', { tab: first.slice(0, 8) }, from);
		await page.waitForTimeout(200);
		expect((await panes(page))[0] === second, 'the person was taken away');
		await shot(page, 'pointed');
		// the one they are at takes them, once they stop writing
		await page.locator('[data-pane]:visible').first().click();
		await page.keyboard.type('x');
		await done(
			page,
			'go_to_tab',
			{ tab: first.slice(0, 8) },
			{ paneId: second },
		);
		expect((await panes(page))[0] === second, 'they were writing');
		await rests(page);
		await done(
			page,
			'go_to_tab',
			{ tab: first.slice(0, 8) },
			{ paneId: second },
		);
		await page.waitForTimeout(200);
		expect((await panes(page)).length === 2, 'they were not taken there');
	},
	'its tab is named, and it tells what is open': async (page) => {
		await done(page, 'name_tab', { color: 'green', name: 'Release' });

		const [tab] = await list(page);

		expect(tab.name === 'Release' && tab.isShown, JSON.stringify(tab));
		expect(tab.panes[0].isYou === true, 'it does not know which it is');
		await refused(page, 'go_to_tab', { tab: 'zzzzzzzz' });
		await done(page, 'leave_notice', {
			body: 'All green',
			title: 'Tests ended',
		});
	},
	'a command runs in a terminal that is seen': async (page) => {
		const [own] = await panes(page);

		await page.locator('[data-pane]').first().click();

		const tried = await done(
			page,
			'run_in_terminal',
			{ command: 'help' },
			{ step: 'check' },
		);

		expect(tried.place === '~/projects/api', `it runs in ${tried.place}`);
		expect((await panes(page)).length === 1, 'trying opened a terminal');

		const { target } = await done(page, 'run_in_terminal', {
			command: 'help',
			where: tried.place,
		});

		await page.waitForFunction(
			(id) =>
				/help[\s\S]*\n/u.test(
					globalThis.__vektoraTerminals()[id] ?? '',
				),
			target,
		);
		expect((await keyboard(page)) === own, 'the keyboard went away');
		await shot(page, 'run');

		const { text } = await done(page, 'read_terminal', {
			lines: 3,
			terminal: target.slice(0, 8),
		});

		expect(text.length > 0 && text.split('\n').length <= 3, text);
		await page.evaluate(() => {
			globalThis.__vektoraTyped = [];
		});
		await done(page, 'write_in_terminal', {
			terminal: target,
			text: 'left',
		});
		expect(
			(
				await page.evaluate(() => globalThis.__vektoraTyped.join(''))
			).includes('left'),
			'it was not written',
		);
		expect(
			!(
				await page.evaluate(() => globalThis.__vektoraTyped.join(''))
			).includes('\r'),
			'it was sent',
		);

		const risky = await done(
			page,
			'write_in_terminal',
			{ enter: true, terminal: target, text: 'rm -rf build' },
			{ step: 'check' },
		);

		expect(risky.isRisky, 'what deletes is not told apart');
		// its own is not another one
		await refused(
			page,
			'write_in_terminal',
			{ terminal: own, text: 'x' },
			{ paneId: own },
		);
	},
	'a tab with no room gets it in another one': async (page) => {
		const [own] = await panes(page);

		for (let count = 0; count < 3; count++)
			await done(
				page,
				'run_in_terminal',
				{ command: 'help' },
				{ paneId: own },
			);
		expect((await panes(page)).length === 4, 'they are not beside');

		const { target } = await done(
			page,
			'run_in_terminal',
			{ command: 'help' },
			{ paneId: own },
		);

		expect((await panes(page)).length === 4, 'the person was taken away');
		await page.waitForFunction(
			(id) => /help/u.test(globalThis.__vektoraTerminals()[id] ?? ''),
			target,
		);
	},
	'an agent is not written to, and all is written down': async (page) => {
		await quick(page, 'Settings: Harnesses');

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

		const [shell] = await panes(page);

		await quick(page, 'Start Incidents');
		await page
			.locator('[data-agent-bar][data-free]')
			.waitFor({ timeout: 9000 });

		const [agent] = await panes(page);
		const from = { paneId: agent };

		expect(
			/agent/u.test(
				await refused(
					page,
					'write_in_terminal',
					{ enter: true, terminal: agent, text: '1' },
					{ paneId: shell, step: 'check' },
				),
			),
			'it does not say why',
		);
		await done(page, 'open_file', { path: 'README.md' }, from);
		await act(
			page,
			'run_in_terminal',
			{ command: 'rm -rf build' },
			{ ...from, step: 'refused' },
		);
		await page
			.locator('[data-agent-bar]')
			.getByRole('button', { name: '2' })
			.last()
			.click();

		const log = page.getByRole('dialog', {
			name: 'What Claude did in Vektora',
		});

		await log.getByText('rm -rf build').waitFor();
		expect(
			/Not done/u.test(await log.innerText()),
			'it does not say it was refused',
		);
		await page.waitForTimeout(250);
		await shot(page, 'log');
		await page.keyboard.press('Escape');
		await log.waitFor({ state: 'hidden' });
	},
	'a card shows all that would be sent': async (page) => {
		const ask = (tool, input) =>
			page.evaluate((one) => globalThis.__vektoraClaudeAsks(one), {
				input,
				tool: `vektora:${tool}`,
			});
		const card = page.locator('section[data-ask]');
		const reject = async () => {
			const button = card.getByRole('button', {
				exact: true,
				name: 'Reject',
			});

			await button.click();
			await card.locator('textarea').waitFor();
			await button.click();
			await card.waitFor({ state: 'detached' });
		};

		await ask('send_request', {
			body: '{"rut":"1-9"}',
			headers: { 'X-Trace': 'abc' },
			method: 'POST',
			url: 'https://api.test/patients',
		});
		await card.waitFor();

		const text = await card.innerText();

		for (const part of [
			'POST https://api.test/patients',
			'X-Trace: abc',
			'"rut"',
		])
			expect(text.includes(part), `${part} is not on the card: ${text}`);
		await shot(page, 'request');
		await page.waitForTimeout(400);
		await reject();
		await ask('read_terminal', { lines: 40, where: 'api' });
		await card.getByText('The last 40 lines of “api”').waitFor();
		await shot(page, 'read');
		await page.waitForTimeout(400);
		await reject();
		await ask('write_in_terminal', {
			enter: true,
			text: 'bun dev',
			where: 'web',
		});
		await card.getByText('It is sent with Enter.').waitFor();
		await shot(page, 'write');
	},
};
const quick = async (page, text) => {
	await page.keyboard.press('Control+Shift+K');
	await page.getByRole('combobox', { name: 'Search' }).fill(text);
	await page.locator('[role="option"]').first().waitFor();
	await page.keyboard.press('Enter');
};
const looks = {
	'a card shows all that would be sent': { theme: 'light' },
};

let count = 0;

for (const [name, run] of Object.entries(checks)) {
	const page = await open(looks[name]);

	[page.own] = await panes(page);

	count += 1;
	try {
		await run(page);
		results.push({ name, ok: true });
	} catch (error) {
		await shot(page, `failed-${count}`).catch(() => undefined);
		results.push({
			error: String(error).split('\n').slice(0, 4).join(' '),
			name,
			ok: false,
		});
	}
	await page.context().close();
}

await browser.close();
console.log(JSON.stringify({ problems, results }, null, 2));
process.exit(problems.length === 0 && results.every(({ ok }) => ok) ? 0 : 1);
