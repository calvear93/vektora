#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the commit box of
 * the git panel (the type and the scope of Conventional Commits with gitmoji, the
 * message asked of an agent that is open or of a new session) and the avatars that
 * are people by their role or animals. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/commit-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { leaveSettings } from './start.lib.mjs';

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
	const quick = async (text) => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
		await page.keyboard.press('Enter');
	};
	const git = page.getByRole('region', { name: 'Git' });
	const message = git.getByRole('textbox', { name: 'Commit message' });
	const type = git.getByRole('combobox', { name: 'Type of change' });
	const scope = git.getByRole('textbox', { name: 'Scope' });
	const written = (text) =>
		page.waitForFunction(
			(wanted) =>
				document
					.querySelector('textarea[aria-label="Commit message"]')
					?.value.includes(wanted),
			text,
		);

	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await page.goto(url, { waitUntil: 'networkidle' });
	await page.evaluate(() => document.fonts.ready);
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await page.getByRole('tab').first().waitFor();

	await check('the type and the scope write the prefix', async () => {
		await page.keyboard.press('Control+Shift+G');
		await git.getByRole('button', { name: 'Stage routes.ts' }).click();
		await git
			.getByRole('region', { name: 'Staged' })
			.getByRole('button', { name: /^M\s*routes\.ts/u })
			.waitFor();

		expect(await scope.isDisabled(), 'a scope with no type');
		await type.selectOption('fix');
		expect(
			(await message.inputValue()) === 'fix 🐛: ',
			`prefix: ${await message.inputValue()}`,
		);
		await git.getByText('It does not say what changed.').waitFor();
		await scope.fill('api');
		await message.press('End');
		await message.pressSequentially('close the pool');
		expect(
			(await message.inputValue()) === 'fix(api) 🐛: close the pool',
			`message: ${await message.inputValue()}`,
		);
		expect(
			(await git.getByRole('status').count()) === 0,
			'a message in the standard is told to lack something',
		);

		// the type is changed: what the message says is kept
		await type.selectOption('refactor');
		expect(
			(await message.inputValue()) === 'refactor(api) ♻️: close the pool',
			`changed: ${await message.inputValue()}`,
		);
		await shot('01-commit-type');

		// written by hand, the pickers follow it
		await message.fill('docs(readme) 📝: say how to run it');
		expect((await type.inputValue()) === 'docs', 'the type did not follow');
		expect(
			(await scope.inputValue()) === 'readme',
			'the scope did not follow',
		);

		await message.fill('Update the readme');
		await git.getByText(/^Not in the standard/u).waitFor();
		await shot('02-commit-problem');
		await message.fill('');
	});

	await check(
		'with no agent in the repository, a new session writes it',
		async () => {
			await git.getByRole('button', { name: 'Write it with AI' }).click();
			await written('feat(api) ✨: read a user by its id');
			expect(
				!(await message.inputValue()).includes('Asked of the agent'),
				'an agent was asked',
			);
			expect(
				(await type.inputValue()) === 'feat',
				'the type is not shown',
			);
			expect(
				(await git.getByRole('status').count()) === 0,
				'the written message is not in the standard',
			);
			await message.fill('');
		},
	);

	await check('an agent that is open is asked from the menu', async () => {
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
		await page.getByRole('button', { exact: true, name: 'Agents' }).click();
		await quick('Start Incidents');

		const running = page.getByRole('region', { name: 'Running' });

		// while it works it cannot be asked: what is typed would answer it
		await running.locator('[data-mood="working"]').waitFor();
		await running.locator('[data-mood="idle"]').waitFor();
		// a bot of its role: nothing in its name tells one
		await running.locator('[data-figure="general"]').waitFor();
		await shot('03-avatar-bot');

		// the git panel of the repository, from its terminal
		await page.getByRole('tab').first().click();
		// open still, from before: the shortcut would close it
		if (!(await message.isVisible()))
			await page.keyboard.press('Control+Shift+G');
		await git
			.getByRole('region', { name: 'Staged' })
			.getByRole('button', { name: /^M\s*routes\.ts/u })
			.waitFor();
		await git
			.getByRole('button', { name: 'Who writes the message' })
			.click();
		await shot('04-commit-who');
		await page.getByRole('menuitem', { name: 'A new session' }).waitFor();
		await page.getByRole('menuitem', { name: /Incidents/u }).click();
		await git.getByText(/^Waiting for /u).waitFor();
		await shot('05-commit-asking');
		await written('Asked of the agent that was open.');
		expect(
			(await message.inputValue()).startsWith(
				'feat(api) ✨: read a user by its id',
			),
			`handed: ${await message.inputValue()}`,
		);
		expect(
			(await git.getByText(/^Waiting for /u).count()) === 0,
			'still waiting',
		);
		await shot('06-commit-handed');
	});

	await check('the bot of a harness is chosen in its form', async () => {
		await page.getByRole('button', { exact: true, name: 'Agents' }).click();

		const running = page.getByRole('region', { name: 'Running' });

		await running
			.getByRole('button', { name: /Incidents/u })
			.click({ button: 'right' });
		await page.getByRole('menuitem', { name: /^Configure/u }).click();
		await page
			.getByRole('dialog', { name: /^Configure /u })
			.getByRole('tab', { name: 'Look' })
			.click();
		await page
			.locator('dialog[open]')
			.last()
			.getByRole('button', { name: /^Icon: /u })
			.click();
		await page
			.getByRole('dialog', { name: 'Icon' })
			.getByRole('button', { exact: true, name: 'Reviewer' })
			.waitFor();
		await page.keyboard.press('Escape');
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
