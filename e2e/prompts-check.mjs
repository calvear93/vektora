#!/usr/bin/env node
// @ts-check
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the window of what
 * the person asked: which kinds are listed, the report of a subagent read as a page, and
 * what each can be used for. The core is imitated (src/app/ipc/history.demo.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/prompts-check.mjs [--shots <dir>]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const at = process.argv.indexOf('--shots');
const shots = at === -1 ? undefined : process.argv[at + 1];

if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
});
const results = [];
const problems = [];
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};
const page = await browser.newPage({
	colorScheme: 'dark',
	viewport: { height: 780, width: 1280 },
});
const shot = async (name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};
const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		await shot(`failed-${results.length}`);
		results.push({
			error: String(error).split('\n').slice(0, 4).join(' '),
			name,
			ok: false,
		});
	}
};

page.setDefaultTimeout(6000);
page.on('pageerror', (error) => problems.push(error.message));

const board = page.getByRole('dialog', { name: 'Messages' });
const kind = (name) =>
	board
		.getByRole('group', { name: 'What is shown' })
		.getByRole('button', { name: new RegExp(`^${name}`, 'u') });
const messages = board.locator('[data-board-item]');

try {
	await page.goto(process.env.VEKTORA_URL ?? 'http://localhost:1420', {
		waitUntil: 'networkidle',
	});
	await page.keyboard.press('Control+Shift+R');
	await board.waitFor();

	await check('it opens on what the person wrote, by day', async () => {
		await messages.first().waitFor();
		expect(
			(await kind('You').getAttribute('aria-pressed')) === 'true' &&
				(await kind('Subagents').getAttribute('aria-pressed')) ===
					'false',
			'the kinds it opens with',
		);

		const texts = await messages.allTextContents();

		expect(texts.length === 3, `it lists ${JSON.stringify(texts)}`);
		expect(
			(await board.getByRole('listitem').getByRole('heading').count()) >=
				1,
			'no day is named',
		);
		await shot('person');
	});
	await check(
		'the last kind that is shown cannot be taken away',
		async () => {
			await kind('You').click();
			expect((await messages.count()) === 3, 'nothing is listed');
		},
	);
	await check(
		'a report is read as a page, with nothing around it',
		async () => {
			await kind('Subagents').click();
			await kind('You').click();
			expect(
				(await messages.count()) === 1,
				'more than the report is listed',
			);
			await board
				.getByRole('listitem')
				.getByText('Uses of the old route')
				.waitFor();
			await board.locator('article strong').getByText('Six').waitFor();

			const text = await board.innerText();

			expect(
				!/agent-message|hand-back/u.test(text),
				'what wraps it is shown',
			);
			// it is not the person who says it again
			expect(
				(await board
					.getByRole('button', { name: 'Use again' })
					.count()) === 0,
				'a report can be sent as a message',
			);
			await shot('agent');
		},
	);
	await check('what Claude answered is there, read as a page', async () => {
		await kind('Claude').click();
		await kind('Subagents').click();
		expect((await messages.count()) === 2, 'its answers are not listed');
		await board
			.getByRole('listitem')
			.getByText('The route is there, with its test:')
			.waitFor();
		await board
			.locator('article strong')
			.getByText('with its test')
			.waitFor();
		// it is in the logs of Claude, which are not touched
		expect(
			(await board
				.getByRole('button', { exact: true, name: 'Remove' })
				.count()) === 0,
			'what Claude keeps can be removed',
		);
		await shot('claude');
		await kind('Subagents').click();
		await kind('Claude').click();
	});
	await check('all of them together, and the choice is kept', async () => {
		for (const name of ['You', 'Commands', 'System'])
			await kind(name).click();
		expect((await messages.count()) === 7, 'not all are listed');
		expect(
			await messages
				.getByText('!git status')
				.evaluate((one) =>
					/mono/iu.test(getComputedStyle(one).fontFamily),
				),
			'a command is not in letters of one width',
		);
		await shot('all');
		await page.emulateMedia({ colorScheme: 'light' });
		await shot('all-light');
		await page.keyboard.press('Escape');
		await board.waitFor({ state: 'hidden' });
		await page.keyboard.press('Control+Shift+R');
		await messages.first().waitFor();
		expect((await messages.count()) === 7, 'the choice was forgotten');
	});
	await check(
		'the search and the arrows go through what is listed',
		async () => {
			const find = board.getByPlaceholder('Search the messages');

			await find.fill('git');
			await board
				.locator('[data-board-item][aria-current]')
				.getByText('!git status')
				.waitFor();
			await find.fill('');
			await find.press('ArrowDown');
			expect(
				(await messages.nth(1).getAttribute('aria-current')) === 'true',
				'the arrow did not go to the second',
			);
		},
	);
	await check('it fits a narrow window', async () => {
		await page.setViewportSize({ height: 700, width: 820 });
		await page.waitForTimeout(300);
		await shot('narrow');
		expect(
			await board.evaluate(
				(one) => one.scrollWidth <= one.clientWidth + 1,
			),
			'it is wider than its window',
		);
		expect(
			(await board.getByPlaceholder('Search the messages').boundingBox())
				.width > 100,
			'there is no room to search',
		);
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok).length;

console.log(JSON.stringify({ failed, problems, results }, null, 2));
process.exit(failed || problems.length ? 1 : 0);
