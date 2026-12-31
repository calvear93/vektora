#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the message to an
 * agent: it opens with its key, takes several lines, offers files and commands, goes back
 * to what was sent, keeps what was not, takes pictures, and is sent whole and only when
 * nothing is being asked. A shell keeps the key for itself.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/composer-check.mjs [--shots <dir>]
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
const typed = (page) =>
	page.evaluate(() => (globalThis.__vektoraTyped ?? []).join(''));
const shot = async (page, name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};
const quick = async (page, text) => {
	await page.keyboard.press('Control+Shift+K');
	await page.getByRole('combobox', { name: 'Search' }).fill(text);
	await page.locator('[role="option"]').first().waitFor();
	await page.keyboard.press('Enter');
};
/** Starts an agent of the preview, and waits for it to be ready. */
const startAgent = async (page) => {
	await quick(page, 'Settings: Harnesses');

	const settings = page.getByRole('dialog', { name: 'Settings' });

	await settings
		.getByLabel('New folder', { exact: true })
		.fill('~/harnesses');
	await settings.getByRole('button', { exact: true, name: 'Add' }).click();
	await settings
		.getByRole('button', { name: 'Remove ~/harnesses' })
		.waitFor();
	await leaveSettings(page);
	await quick(page, 'Start Incidents');
	await page
		.locator('[data-agent-bar][data-free]')
		.waitFor({ timeout: 9000 });
	await page.evaluate(() => {
		globalThis.__vektoraTyped = [];
	});
};
const field = (page) => page.locator('[data-composer] textarea');
const value = (page) => field(page).inputValue();
const compose = async (page) => {
	await startAgent(page);
	await page.locator('[data-pane]:visible').first().click();
	await page.keyboard.press('Control+g');
	await field(page).waitFor();
	await page.waitForTimeout(100);
};
const sent = async (page, text) => {
	await page.waitForFunction((wanted) => {
		const all = (globalThis.__vektoraTyped ?? []).join('');

		return all.includes(wanted) && all.endsWith('\r');
	}, text);
};

const checks = {
	'a shell keeps the key for itself': async (page) => {
		await page.locator('[data-pane]').first().click();
		await page.keyboard.press('Control+g');
		await page.waitForTimeout(200);
		expect((await field(page).count()) === 0, 'a shell has a message');
		expect(
			(await typed(page)).includes('\u0007'),
			'the shell did not get the key',
		);
	},
	'several lines are written and sent whole': async (page) => {
		await compose(page);
		await page.keyboard.type('First');
		await page.keyboard.press('Shift+Enter');
		await page.keyboard.type('Second');
		expect((await value(page)) === 'First\nSecond', await value(page));
		await shot(page, 'open');
		expect((await typed(page)) === '', 'it was typed before it was sent');
		await page.keyboard.press('Enter');
		await sent(page, 'Second');
		expect((await value(page)) === '', 'what was sent is still there');
		expect(
			await field(page).evaluate((one) => one === document.activeElement),
			'the keyboard went away',
		);
	},
	'a file is found by its name, with the keyboard': async (page) => {
		await compose(page);
		await page.keyboard.type('Look at @rout');
		await page.locator('[data-composer] [role="option"]').first().waitFor();
		await shot(page, 'files');
		await page.keyboard.press('Enter');

		const text = await value(page);

		expect(/^Look at @src\/.*rout.*\.ts $/u.test(text), text);
		await page.keyboard.press('Control+z');
		expect((await value(page)) === 'Look at @rout', 'it cannot be undone');
	},
	'a command is offered with what it does': async (page) => {
		await compose(page);
		await page.keyboard.type('/rev');
		await page
			.locator('[data-composer]')
			.getByRole('option', { name: /Reviews the changes/u })
			.waitFor();
		await shot(page, 'commands');
		await page.keyboard.press('Tab');
		expect((await value(page)) === '/review ', await value(page));
		await page.keyboard.type('main');
		await page.keyboard.press('Enter');
		await sent(page, '/review main');
	},
	'Escape closes the list first, and then the message, which is kept': async (
		page,
	) => {
		await compose(page);
		await page.keyboard.type('Half @r');
		await page.locator('[data-composer] [role="option"]').first().waitFor();
		await page.keyboard.press('Escape');
		expect(
			(await page.locator('[data-composer] [role="option"]').count()) ===
				0,
			'the list stayed',
		);
		await page.keyboard.press('Escape');
		await field(page).waitFor({ state: 'detached' });
		await page.waitForTimeout(150);
		await page.keyboard.press('Control+g');
		await field(page).waitFor();
		expect((await value(page)) === 'Half @r', 'what was written is gone');
	},
	'the arrow up brings back what was sent': async (page) => {
		await compose(page);
		for (const text of ['one', 'two']) {
			await page.keyboard.type(text);
			await page.keyboard.press('Enter');
			await sent(page, text);
		}
		await page.keyboard.type('new');
		await page.keyboard.press('Home');
		await page.keyboard.press('ArrowUp');
		expect((await value(page)) === 'two', await value(page));
		await page.keyboard.press('ArrowUp');
		expect((await value(page)) === 'one', await value(page));
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('ArrowDown');
		expect((await value(page)) === 'new', 'what was being written is lost');
	},
	'the key that sends can be the other one': async (page) => {
		await compose(page);
		await page
			.getByRole('button', { name: 'Shift+Enter for a new line' })
			.click();
		await page.keyboard.type('a');
		await page.keyboard.press('Enter');
		await page.keyboard.type('b');
		expect((await value(page)) === 'a\nb', await value(page));
		await page.keyboard.press('Shift+Enter');
		await sent(page, 'b');
	},
	'a picture that is pasted goes with it, and can be taken out': async (
		page,
	) => {
		await compose(page);
		await page.evaluate(() => {
			const data = new DataTransfer();

			data.items.add(
				new File([new Uint8Array(4)], 'a.png', { type: 'image/png' }),
			);
			document.querySelector('[data-composer] textarea').dispatchEvent(
				new ClipboardEvent('paste', {
					bubbles: true,
					cancelable: true,
					clipboardData: data,
				}),
			);
		});
		await page.getByText('paste-demo-4.png').waitFor();
		await shot(page, 'picture');
		await page
			.getByRole('button', { name: 'Remove paste-demo-4.png' })
			.click();
		expect(
			(await page.locator('[data-composer] li').count()) === 0,
			'it stayed',
		);
		expect(
			await page
				.getByRole('button', { exact: true, name: 'Send' })
				.isDisabled(),
			'nothing can be sent',
		);
	},
	'nothing is sent while Claude asks something': async (page) => {
		await compose(page);
		await page.keyboard.type('later');
		await page.evaluate(() => {
			const paneId =
				document.querySelector('[data-composer]').dataset.composer;

			globalThis.__vektoraClaudeAsks({
				input: { command: 'ls' },
				paneId,
			});
		});
		await page
			.getByText('It is asking something: answer that first')
			.waitFor();
		await shot(page, 'asked');
		await field(page).focus();
		await page.keyboard.press('Enter');
		await page.waitForTimeout(400);
		expect((await typed(page)) === '', 'it was sent over the question');
		expect((await value(page)) === 'later', 'it was lost');
	},
	'light, small and by touch': async (page) => {
		await startAgent(page);
		await page.getByRole('button', { name: 'Write a message' }).click();
		await page.keyboard.type('Revisa @');
		await page.locator('[data-composer] [role="option"]').first().waitFor();
		await shot(page, 'touch');
	},
};
const looks = {
	'light, small and by touch': {
		density: 'touch',
		height: 620,
		theme: 'light',
		width: 820,
	},
};

let count = 0;

for (const [name, run] of Object.entries(checks)) {
	const page = await open(looks[name]);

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
