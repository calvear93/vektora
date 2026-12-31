#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the app as the editor
 * of Claude: an edit opens beside its terminal, is put right and accepted, rejected or
 * left to the terminal, and what the person looks at is told until they stop it. The
 * way to a real Claude is in `claude-work-real-check`.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/claude-editor-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { goToSetting, leaveSettings, startTerminal } from './start.lib.mjs';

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
const quick = async (page, text) => {
	await page.keyboard.press('Control+Shift+K');
	await page.getByRole('combobox', { name: 'Search' }).fill(text);
	await page.locator('[role="option"]').first().waitFor();
	await page.keyboard.press('Enter');
};
const open = async (look = {}) => {
	const context = await browser.newContext({
		viewport: { height: 780, width: look.width ?? 1280 },
	});

	await context.addInitScript(
		([theme, density]) => {
			localStorage.setItem('ui.theme', theme);
			localStorage.setItem('ui.density', density);
			localStorage.setItem('ui.locale', 'en-US');
		},
		[look.theme ?? 'dark', look.density ?? 'default'],
	);

	const page = await context.newPage();

	page.setDefaultTimeout(5000);
	page.on('pageerror', (error) => problems.push(String(error)));
	page.on('console', (message) => {
		if (message.type() === 'error') problems.push(message.text());
	});
	await page.goto(url, { waitUntil: 'load' });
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
const keyboard = (page) =>
	page.evaluate(
		() =>
			document.activeElement?.closest('[data-pane-frame]')?.dataset
				.paneFrame,
	);
const BEFORE =
	'export const one = 1;\nexport const two = 2;\nexport const three = 3;\n';
const AFTER = BEFORE.replace('two = 2', 'two = 22');
/** Has the Claude of the terminal propose an edit. */
const propose = (page, input = {}) =>
	page.evaluate((one) => globalThis.__vektoraClaudeAsks(one), {
		input: {
			after: AFTER,
			before: BEFORE,
			path: 'D:/api/src/numbers.ts',
			...input,
		},
		tool: 'vektora:proposal',
	});
const told = (page) =>
	page.evaluate(() => globalThis.__vektoraClaudeTold.at(-1)?.answer);
const edit = (page) => page.locator('[data-proposal]');
/** Longer than an edit takes to take a press. */
const settles = (page) => page.waitForTimeout(450);
const press = (page, name) =>
	edit(page).getByRole('button', { exact: true, name }).click();
/** Turns on a part of the integration, as the person does. */
const turnOn = async (page) => {
	await quick(page, 'Settings: Claude');
	await goToSetting(page, 'claude/integration');

	const settings = page.getByRole('dialog', { name: 'Settings' });

	for (const name of ['Connect Claude to Vektora', 'Connect as an editor']) {
		const part = settings.getByRole('switch', { name });

		await part.click();
		await settings.getByRole('switch', { checked: true, name }).waitFor();
	}
	await leaveSettings(page);
};

const checks = {
	'an edit opens beside, and is accepted as it is': async (page) => {
		const [own] = await panes(page);

		await page.locator('[data-pane]').first().click();
		await propose(page);
		await edit(page).locator('.cm-content').first().waitFor();
		expect((await panes(page)).length === 2, 'it is not beside');
		expect((await keyboard(page)) === own, 'the keyboard went away');
		expect(
			(await page.locator('section[data-ask]').count()) === 0,
			'it has a card too',
		);
		await settles(page);
		await shot(page, 'edit');
		await press(page, 'Accept');
		await edit(page).waitFor({ state: 'detached' });
		expect(
			(await told(page)).kind === 'allow',
			JSON.stringify(await told(page)),
		);
		expect((await panes(page)).length === 1, 'its pane stays');
	},
	'it is put right before it is accepted': async (page) => {
		await propose(page);

		const after = edit(page).locator('.cm-content').last();

		await after.waitFor();
		await settles(page);
		await after.getByText('three = 3').click();
		await page.keyboard.press('End');
		await page.keyboard.type(' // mine');
		await edit(page)
			.getByRole('button', { name: 'Accept with my changes' })
			.waitFor();
		await shot(page, 'corrected');
		await press(page, 'Accept with my changes');
		await edit(page).waitFor({ state: 'detached' });

		const answer = await told(page);

		expect(
			answer.kind === 'edited' &&
				answer.text ===
					AFTER.replace('three = 3;', 'three = 3; // mine'),
			JSON.stringify(answer),
		);
	},
	'it is rejected, left to the terminal, and gone with Claude': async (
		page,
	) => {
		await propose(page);
		await edit(page).waitFor();
		await settles(page);
		await press(page, 'Reject');
		await edit(page).waitFor({ state: 'detached' });
		expect((await told(page)).kind === 'deny', 'it was not rejected');

		await propose(page);
		await edit(page).waitFor();
		await settles(page);
		await press(page, 'Answer in the terminal');
		await edit(page).waitFor({ state: 'detached' });
		expect((await told(page)).kind === 'release', 'it was not left');

		const id = await propose(page);

		await edit(page).waitFor();
		await page.evaluate((one) => globalThis.__vektoraClaudeGone(one), id);
		await edit(page).waitFor({ state: 'detached' });
		expect((await panes(page)).length === 1, 'its pane stays');
		// its pane closed by the person: Claude asks in the terminal
		await propose(page);
		await edit(page).waitFor();
		await page
			.locator('[data-pane-frame^="proposal:"]')
			.getByRole('button', { name: /^Close/u })
			.first()
			.click();
		await edit(page).waitFor({ state: 'detached' });
		await page.waitForTimeout(200);
		expect(
			(await told(page)).kind === 'release',
			'Claude waits for nobody',
		);
		expect((await panes(page)).length === 1, 'it came back');
	},
	'one after the other, and what is risky is asked twice': async (page) => {
		await propose(page);
		await propose(page, { path: 'D:/api/.env.local' });
		await edit(page).waitFor();
		await settles(page);
		await press(page, 'Accept');
		await edit(page).getByRole('status').waitFor();
		await settles(page);
		await shot(page, 'risky');
		await press(page, 'Accept');
		expect(
			(await told(page)).kind === 'allow',
			'the first was not accepted',
		);
		expect((await edit(page).count()) === 1, 'one press was enough');
		await settles(page);
		await press(page, 'Yes, allow it');
		await edit(page).waitFor({ state: 'detached' });
	},
	'its permission has a card in the terminal, and one answer is enough': async (
		page,
	) => {
		const card = page.locator('section[data-ask]');
		const both = async () => {
			await page.evaluate(
				(after) =>
					globalThis.__vektoraClaudeAsks({
						input: {
							content: after,
							file_path: 'D:\\api\\src\\numbers.ts',
						},
						suggestions: [
							{
								destination: 'session',
								directories: ['D:/api'],
								type: 'addDirectories',
							},
						],
						tool: 'Write',
					}),
				AFTER,
			);
			await propose(page);
			await edit(page).locator('.cm-content').first().waitFor();
			await card.waitFor();
			await settles(page);
		};
		const over = async () => {
			await edit(page).waitFor({ state: 'detached' });
			await card.waitFor({ state: 'detached' });
			expect((await panes(page)).length === 1, 'its pane stays');
		};
		const close = () =>
			page
				.locator('[data-pane-frame^="proposal:"]')
				.getByRole('button', { name: /^Close/u })
				.first()
				.click();
		const count = () =>
			page.evaluate(() => globalThis.__vektoraClaudeTold.length);

		await both();
		await shot(page, 'permission');
		expect((await card.count()) === 1, 'it has more than one card');
		expect(
			(await card.getByRole('img').innerText()).replaceAll(/\s/gu, '') ===
				'+1−1',
			await card.getByRole('img').innerText(),
		);
		expect((await card.locator('pre').count()) === 0, 'it is told twice');
		await card.getByRole('button', { name: /D:\/api/u }).waitFor();
		await card.getByRole('button', { exact: true, name: 'Allow' }).click();
		await over();
		expect((await count()) === 1, 'it was answered twice');

		// closed, its card stays, and opens it again
		await both();
		await close();
		await edit(page).waitFor({ state: 'detached' });
		await page.waitForTimeout(300);
		expect((await count()) === 1, 'closing it answered');
		expect((await card.locator('pre').count()) === 1, 'it is not whole');
		await shot(page, 'permission-alone');
		await card.getByRole('button', { name: 'See the changes' }).click();
		await edit(page).locator('.cm-content').first().waitFor();
		await settles(page);
		await press(page, 'Reject');
		await over();
		expect((await told(page)).kind === 'deny', 'it was not rejected');
		expect((await count()) === 2, 'it was answered twice');
	},
	'what Claude Code asks by itself has a card': async (page) => {
		const card = page.locator('section[data-choice]');
		const demo = async (command) => {
			await page.locator('[data-pane]').first().click();
			await page.keyboard.type(command);
			await page.keyboard.press('Enter');
			// a permission waits for the card of its hook first
			await card.waitFor({ timeout: 9000 });
			await settles(page);
		};

		await turnOn(page);
		await demo('switch-model');
		await shot(page, 'switch-model');
		expect((await card.count()) === 1, 'there is more than one');
		await card.getByRole('heading', { name: 'Switch model?' }).waitFor();
		await card.getByText('This conversation is cached').waitFor();
		await card.getByRole('button', { name: 'No, go back' }).waitFor();
		// left to the terminal, it does not come back by itself
		await card
			.getByRole('button', { name: 'Answer in the terminal' })
			.click();
		await card.waitFor({ state: 'detached' });

		await demo('create-file');
		await shot(page, 'create-file');
		await card
			.getByRole('button', { name: /qa-lectura for this session/u })
			.waitFor();
		// its hook came late: only that card
		const id = await page.evaluate(() =>
			globalThis.__vektoraClaudeAsks({
				input: { content: 'x', file_path: 'D:/x/accesos.mac' },
				tool: 'Write',
			}),
		);

		await page.locator('section[data-ask]').waitFor();
		expect((await card.count()) === 0, 'there are two cards');
		await page.evaluate((one) => globalThis.__vektoraClaudeGone(one), id);
		await card.waitFor({ timeout: 9000 });
		await settles(page);
		// it types the number, and nothing else
		await card.getByRole('button', { exact: true, name: 'Yes' }).click();
		await card.waitFor({ state: 'detached' });
	},
	'a narrow pane keeps its answers on show': async (page) => {
		await propose(page);
		await edit(page).locator('.cm-content').first().waitFor();
		await settles(page);
		await shot(page, 'narrow');

		const box = await edit(page).boundingBox();
		const accept = await edit(page)
			.getByRole('button', { exact: true, name: 'Accept' })
			.boundingBox();

		expect(
			accept &&
				accept.x >= box.x &&
				accept.x + accept.width <= box.x + box.width,
			JSON.stringify({ accept, box }),
		);
	},
	'what is looked at is told, until it is stopped': async (page) => {
		await turnOn(page);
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
		await quick(page, 'Start Incidents');
		await page
			.locator('[data-agent-bar][data-free]')
			.waitFor({ timeout: 9000 });

		const [agent] = await panes(page);
		const seen = () =>
			page.evaluate((id) => globalThis.__vektoraEditorSeen[id], agent);

		expect(
			(await page.locator('[data-shared-document]').count()) === 0,
			'it is there with nobody connected',
		);
		await page.evaluate(
			(id) => globalThis.__vektoraEditorConnects(id),
			agent,
		);

		const shared = page.locator('[data-shared-document]');

		await shared.waitFor();
		await page.evaluate((todo) => globalThis.__vektoraDo(todo), {
			input: { path: 'README.md' },
			name: 'open_file',
			paneId: agent,
		});
		await page.waitForTimeout(400);
		expect(!(await seen()), 'one that Claude opened was told as chosen');

		const file = page.locator('[data-pane-frame]:visible').last();

		await file.getByRole('heading').first().click();
		await shared.getByText('README.md').waitFor({ state: 'attached' });
		await shot(page, 'shared');
		expect(
			/README\.md$/u.test((await seen()).path),
			JSON.stringify(await seen()),
		);

		await shared.click();
		await page.waitForTimeout(400);
		expect((await seen()) === null, 'it is still told');
		expect(
			(await shared.getAttribute('aria-pressed')) === 'false',
			'it does not say so',
		);
		await shared.click();
		// the bar stays in one line, whatever its room
		for (const width of [1000, 1100, 1300, 1500, 1700, 1900, 2300]) {
			await page.setViewportSize({ height: 780, width });
			await page.waitForTimeout(250);

			const bar = await page.locator('[data-agent-bar]').boundingBox();

			expect(
				bar.height < 50,
				`at ${width} the bar is ${bar.height} tall`,
			);
			await shot(page, `bar-${width}`);
		}
		await page.setViewportSize({ height: 780, width: 1280 });
		await page.waitForTimeout(250);
		await shot(page, 'unshared');
	},
};
const looks = {
	'a narrow pane keeps its answers on show': { density: 'touch', width: 900 },
	'one after the other, and what is risky is asked twice': { theme: 'light' },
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
