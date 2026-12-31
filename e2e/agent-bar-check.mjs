#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the bar under the
 * terminal of an agent: it shows what the session runs with, types what changes it
 * (model, reasoning, mode, fast mode, actions) only while the agent is ready, and
 * keeps what new agents start with. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/agent-bar-check.mjs [--shots <dir>]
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
	const bar = page.locator('[data-agent-bar]');
	const session = bar.getByRole('button', { name: /^Session:/u });
	const panel = page.getByRole('dialog', { name: 'Session' });
	const part = (name) => panel.getByRole('group', { exact: true, name });
	const choose = async (of, name) => {
		if (!(await panel.isVisible())) await session.click();
		await part(of).getByRole('button', { name }).first().click();
	};
	const valueOf = (name) => session.getAttribute(`data-${name}`);
	const more = bar.getByRole('button', { name: 'More of this session' });
	const typed = () =>
		page.evaluate(() =>
			Object.values(globalThis.__vektoraTerminals()).join('\n'),
		);

	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await page.goto(url, { waitUntil: 'networkidle' });
	await page.evaluate(() => document.fonts.ready);
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await page.getByRole('tab').first().waitFor();

	await check('a terminal that runs no agent has no bar', async () => {
		expect((await bar.count()) === 0, 'a shell has the bar of an agent');
	});

	await check(
		'the bar shows the session, and waits for the agent to be ready',
		async () => {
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
			await page
				.getByRole('button', { exact: true, name: 'Agents' })
				.click();
			await quick('Start Incidents');
			await bar.waitFor();

			// while it works, nothing is typed to it: its mode waits, and a model that
			// is chosen is asked about first, and kept for when it ends
			await session.click();
			expect(
				await part('Mode').getByRole('button').first().isDisabled(),
				'the mode can be changed too soon',
			);
			await choose('Model', /^Sonnet/u);

			const asks = page.getByRole('alertdialog');

			await asks.waitFor();
			await shot('01-bar-busy');
			expect(
				!(await typed()).includes('/model'),
				'it was typed to an agent that works',
			);
			await asks
				.getByRole('button', { name: 'Change when it ends' })
				.click();
			await page.locator('[data-agent-bar][data-free]').waitFor();
			await page.waitForFunction(() =>
				Object.values(globalThis.__vektoraTerminals())
					.join('\n')
					.includes('Set model to Sonnet 5.6 for this session only'),
			);
			// what the tool told of its session
			expect(
				(await valueOf('model')) === 'sonnet',
				`model: ${await valueOf('model')}`,
			);
			expect(
				(await valueOf('effort')) === 'medium',
				`effort: ${await valueOf('effort')}`,
			);
			await bar
				.getByRole('button', { name: /^Session: .*plan/iu })
				.waitFor();

			// and the status bar says it quietly, whatever is on show
			const quiet = (
				await page.locator('[data-session-status]').innerText()
			).replaceAll(/\s+/gu, ' ');

			expect(
				quiet === 'Sonnet · Medium',
				`the status bar says: ${quiet}`,
			);
			await shot('02-bar-ready');
		},
	);

	await check(
		'choosing a model or a reasoning changes this session alone',
		async () => {
			await session.click();
			await panel.waitFor();
			await page.waitForTimeout(300);
			await shot('03-session');
			await choose('Model', /^Opus/u);
			await choose('Reasoning', /^High$/u);
			await page.waitForFunction(() =>
				Object.values(globalThis.__vektoraTerminals())
					.join('\n')
					.includes('Set effort level to high for this session only'),
			);

			const text = await typed();

			expect(
				!text.includes('your default for new sessions'),
				'every session was changed',
			);
			expect(
				(await valueOf('model')) === 'opus',
				'the model is not shown',
			);
			expect(
				(await valueOf('effort')) === 'high',
				'the effort is not shown',
			);
			await shot('03-bar-changed');
		},
	);

	await check(
		'the mode goes to the next one, and clearing asks first',
		async () => {
			await choose('Mode', /^Accept edits/u);
			await page.keyboard.press('Escape');
			await panel.waitFor({ state: 'hidden' });
			await more.click();
			await shot('04-bar-more');
			const fast = page.getByRole('menuitemcheckbox', {
				name: 'Fast mode',
			});

			expect(!(await fast.isChecked()), 'it is fast already');
			await fast.click();
			await page.waitForFunction(() =>
				Object.values(globalThis.__vektoraTerminals())
					.join('\n')
					.includes('/fast on'),
			);
			// it stays open, to see it change
			await fast.and(page.locator('[aria-checked="true"]')).waitFor();
			await shot('04b-fast');
			await page.keyboard.press('Escape');

			await more.click();
			await page
				.getByRole('menuitem', { name: 'Clear the conversation' })
				.click();

			const sure = page.getByRole('alertdialog');

			await sure.getByText(/forgets everything/u).waitFor();
			await page.keyboard.press('Escape');
			await sure.waitFor({ state: 'hidden' });
			expect(
				!(await typed()).includes('/clear'),
				'the conversation was cleared unasked',
			);
		},
	);

	const shortcuts = bar.locator('[data-shortcut]');
	const kept = () =>
		page.evaluate(
			() =>
				Object.values(
					globalThis.__vektoraConfig?.().harnessOverrides ?? {},
				)[0]?.shortcuts,
		);

	await check('a shortcut is added from the bar, and used', async () => {
		const add = bar.getByRole('button', { name: 'Add a shortcut' });
		const form = page.getByRole('dialog', { name: 'Add a shortcut' });

		expect((await shortcuts.count()) === 0, 'there were some already');
		await add.click();
		// a command that expects more is left written
		expect(
			await form
				.getByRole('radio', { name: 'Leave written' })
				.isChecked(),
			'harness-start would be sent with nothing after it',
		);
		await page.waitForTimeout(300);
		await shot('07-shortcut-new');
		await form.getByRole('button', { name: 'Add a shortcut' }).click();
		await form.waitFor({ state: 'hidden' });

		await add.click();
		await form
			.getByRole('combobox', { name: 'Command' })
			.selectOption('/git:sync');
		await form.getByRole('button', { name: 'Add a shortcut' }).click();
		await form.waitFor({ state: 'hidden' });
		await bar.getByRole('button', { name: 'Git sync' }).hover();
		await page.waitForTimeout(700);
		await shot('08-shortcuts');
		await bar.getByRole('button', { name: 'Git sync' }).click();
		await page.waitForFunction(() =>
			Object.values(globalThis.__vektoraTerminals())
				.join('\n')
				.includes('/git:sync'),
		);
		await page.locator('[data-agent-bar][data-free]').waitFor();
		await bar.getByRole('button', { name: 'Harness start' }).click();
		await page.waitForFunction(() =>
			Object.values(globalThis.__vektoraTerminals())
				.join('\n')
				.includes('/harness-start'),
		);
		expect(
			JSON.stringify((await kept()).map(({ isDraft }) => isDraft)) ===
				'[true,false]',
			`kept: ${JSON.stringify(await kept())}`,
		);
	});

	await check(
		'they are edited where the harness is, all of them',
		async () => {
			const settings = page.getByRole('dialog', {
				name: /^Configure /u,
			});

			await more.click();
			await page
				.getByRole('menuitem', { name: 'Configure the shortcuts' })
				.click();
			await settings
				.getByRole('button', { name: 'Add a shortcut' })
				.click();
			await settings
				.getByRole('textbox', { name: 'Command' })
				.last()
				.fill('resume what is left');
			await shot('09-shortcuts-dialog');
			// with the arrows, the last one goes first
			await settings
				.getByRole('button', { name: /^Move “Resume/u })
				.press('ArrowUp');
			await settings
				.getByRole('button', { name: /^Move “Resume/u })
				.press('ArrowUp');
			await settings
				.getByRole('button', { name: 'Set as default' })
				.click();
			await page.waitForTimeout(200);
			await page.keyboard.press('Escape');
			await settings.waitFor({ state: 'hidden' });
			await page.waitForFunction(
				() =>
					document
						.querySelector('[data-agent-bar] [data-shortcut]')
						?.getAttribute('data-shortcut') ===
					'resume what is left',
			);
			expect((await shortcuts.count()) === 3, 'they are not three');
		},
	);

	await check('one asks before it is sent, when it is told to', async () => {
		const sync = bar.getByRole('button', { name: 'Git sync' });
		const question = page.getByRole('alertdialog', {
			name: 'Send “Git sync”?',
		});
		const times = () =>
			page.evaluate(
				() =>
					Object.values(globalThis.__vektoraTerminals())
						.join('\n')
						.split('/git:sync').length,
			);

		await page.locator('[data-agent-bar][data-free]').waitFor();
		await sync.click({ button: 'right' });
		await page
			.getByRole('menuitemcheckbox', { name: 'Ask before sending' })
			.click();
		await page.waitForTimeout(300);

		const before = await times();

		await sync.click();
		await question.waitFor();
		await shot('09-shortcut-asks');
		await question.getByRole('button', { name: 'Cancel' }).click();
		await question.waitFor({ state: 'hidden' });
		expect((await times()) === before, 'it was sent without a yes');
		await sync.click();
		await question.getByRole('button', { name: 'Send it' }).click();
		await page.waitForFunction(
			(count) =>
				Object.values(globalThis.__vektoraTerminals())
					.join('\n')
					.split('/git:sync').length > count,
			before,
		);
		await page.locator('[data-agent-bar][data-free]').waitFor();
	});

	await check(
		'one opened by its folder has the ones of its harness',
		async () => {
			const before = await shortcuts.count();
			const rename = (toWindows) =>
				page.evaluate(async (isWindows) => {
					const from =
						'/src/app/features/workspace/workspace.store.ts';
					const served = await (await fetch(from)).text();
					const [, jotai] = /from "([^"]*\/jotai\.js[^"]*)"/u.exec(
						served,
					);
					const { getDefaultStore } = await import(jotai);
					const { workspaceAtom } = await import(from);
					const swap = (path) =>
						isWindows
							? path.replaceAll('/', '\\')
							: path.replaceAll('\\', '/');

					const store = getDefaultStore();
					const now = store.get(workspaceAtom);

					store.set(workspaceAtom, {
						...now,
						tabs: now.tabs.map((tab) => ({
							...tab,
							panes: tab.panes.map((pane) =>
								pane.agent
									? {
											...pane,
											agent: {
												...pane.agent,
												harnessId: swap(
													pane.agent.harnessId,
												),
											},
										}
									: pane,
							),
						})),
					});
				}, toWindows);

			expect(before > 0, 'there is none to look for');
			// as a talk that goes on or a task tell it
			await rename(true);
			await page.waitForTimeout(300);
			const after = await shortcuts.count();

			await rename(false);
			expect(after === before, `${after} of ${before} are seen`);
		},
	);

	await check('the right click on one takes it out', async () => {
		await shortcuts.first().click({ button: 'right' });
		await page.waitForTimeout(300);
		await shot('10-shortcut-menu');
		await page.getByRole('menuitem', { name: 'Remove it' }).click();
		await page.waitForFunction(
			() =>
				document.querySelectorAll('[data-agent-bar] [data-shortcut]')
					.length === 2,
		);
	});

	await check(
		'beside another pane it says less, and all of it fits',
		async () => {
			await page.setViewportSize({ height: 780, width: 860 });
			await page
				.getByRole('button', { exact: true, name: 'Split' })
				.click();
			await page.waitForTimeout(500);
			await shot('06-bar-narrow');

			const room = await bar.evaluate((element) => ({
				bar: element.scrollWidth - element.clientWidth,
				pane:
					element.parentElement.parentElement.scrollWidth -
					element.parentElement.parentElement.clientWidth,
				width: element.clientWidth,
			}));

			expect(
				room.bar <= 1 && room.pane <= 1,
				`it does not fit: ${JSON.stringify(room)}`,
			);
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
