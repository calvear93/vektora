#!/usr/bin/env node
// @ts-check
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what Claude wrote to
 * be copied: the button over a quote, a code or a table of the terminal, the notice in
 * the bar, the preview, and what is left in the clipboard. The core is imitated.
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/drafts-check.mjs [--shots <dir>]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startAgent } from './start.lib.mjs';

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
const context = await browser.newContext({
	colorScheme: 'dark',
	permissions: ['clipboard-read', 'clipboard-write'],
	viewport: { height: 780, width: 1280 },
});
const page = await context.newPage();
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

/** What the demo shell draws with `quote`, as Claude would have written it. */
const ANSWER = [
	'Here it is:',
	'',
	'> **One** row of a quote',
	'> and the [next](https://example.com/next)',
	'> and the last',
	'',
	'| one | two |',
	'|-----|-----|',
	'| 1   | 2   |',
	'',
	'> Another, for the chat',
].join('\n');

const terminal = page.locator('[data-pane]').first();
const corner = page.locator('[data-draft-corner]');
const preview = page.getByRole('dialog', { name: 'Draft' });
const clipboard = () =>
	page.evaluate(async () => {
		const [item] = await navigator.clipboard.read();
		const read = async (type) =>
			item.types.includes(type)
				? (await item.getType(type)).text()
				: undefined;

		return {
			html: await read('text/html'),
			text: await read('text/plain'),
		};
	});
/** Where a text of the terminal is on the page. */
const placeOf = async (text) => {
	const row = await page.evaluate((wanted) => {
		const [lines] = Object.values(globalThis.__vektoraTerminals());

		return lines.split('\n').findIndex((line) => line.includes(wanted));
	}, text);
	const box = await terminal.locator('.xterm-screen').boundingBox();
	const rows = await page.evaluate(() => globalThis.__vektoraRows()[0]);

	expect(row >= 0, `"${text}" is not in the terminal`);

	return { x: box.x + 60, y: box.y + ((row + 0.5) * box.height) / rows };
};
const hover = async (text) => {
	const { x, y } = await placeOf(text);

	await page.mouse.move(x + 5, y);
	await page.mouse.move(x, y);
};
const answer = (text) =>
	page.evaluate((said) => {
		const [id] = Object.keys(globalThis.__vektoraTerminals());

		globalThis.__vektoraAnswers({ id, text: said });
	}, text);

try {
	await page.goto(process.env.VEKTORA_URL ?? 'http://localhost:1420', {
		waitUntil: 'networkidle',
	});
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await terminal.waitFor();
	await page.waitForTimeout(600);
	await page.keyboard.type('title ✳ Claude Code\rquote\r');
	await page.waitForTimeout(500);

	await check(
		'a quote nobody told of is copied by what is seen of it',
		async () => {
			await hover('and the next');
			await corner.waitFor();
			await corner
				.getByRole('button', { name: 'Copy with format' })
				.click();
			await page.getByText('Copied with its format').first().waitFor();

			const { text } = await clipboard();

			expect(
				text.replaceAll('\r', '') ===
					'One row of a quote\nand the next\nand the last',
				`text: ${JSON.stringify(text)}`,
			);
			// what is not a quote has none until it is told
			await hover('│ 1');
			await corner.waitFor({ state: 'detached' });
		},
	);
	await check(
		'a quote has its button, and is copied with its format',
		async () => {
			await answer(ANSWER);
			await hover('and the next');
			await corner.waitFor();
			await shot('corner');

			const box = await corner.boundingBox();
			const { y } = await placeOf('One row of a quote');

			expect(
				Math.abs(box.y + box.height / 2 - y) < box.height,
				`it is at ${box.y}, and the quote at ${y}`,
			);
			await corner
				.getByRole('button', { name: 'Copy with format' })
				.click();
			await page.getByText('Copied with its format').waitFor();

			const { html, text } = await clipboard();

			expect(
				html.includes('<strong>One</strong> row of a quote<br>') &&
					html.includes('href="https://example.com/next"'),
				`HTML: ${html}`,
			);
			expect(
				text.replaceAll('\r', '') ===
					'One row of a quote\nand the next (https://example.com/next)\nand the last',
				`text: ${JSON.stringify(text)}`,
			);
			expect(
				await page.evaluate(() =>
					Boolean(document.activeElement?.closest('[data-pane]')),
				),
				'the terminal lost the keyboard',
			);
		},
	);
	await check('a table has it too, with its lines', async () => {
		await hover('│ 1');
		await page.locator('[data-draft-corner="table"]').waitFor();
		await corner.getByRole('button', { name: 'Copy with format' }).click();
		await page.waitForTimeout(300);

		const { html, text } = await clipboard();

		expect(/<td style="border/u.test(html), `HTML: ${html}`);
		expect(
			/one\ttwo\r?\n1\t2/u.test(text),
			`text: ${JSON.stringify(text)}`,
		);
	});
	await check('a table opens in the grid, and a code of a shell runs', async () => {
		const tabs = page.getByRole('tab');
		const count = await tabs.count();
		const back = async () => {
			await tabs.first().click();
			await page.waitForTimeout(300);
		};

		await hover('│ 1');
		await corner.getByRole('button', { name: 'Open as a table' }).click();
		await page.getByRole('columnheader', { name: /two/u }).waitFor();
		expect((await tabs.count()) === count + 1, 'the table has no tab');
		await back();

		// the same words the terminal has: that is how its place is found
		await answer('```bash\nOne row of a quote\n```');
		await hover('One row of a quote');
		await page.locator('[data-draft-corner="code"]').waitFor();
		await shot('corner-code');
		await corner
			.getByRole('button', { name: 'Run in a new terminal' })
			.click();
		await page.waitForFunction(() =>
			Object.values(globalThis.__vektoraTerminals()).some((text) =>
				text.includes('you typed: One row of a quote'),
			),
		);
		await back();
	});
	await check('it goes with the pointer, and with a key', async () => {
		await hover('and the next');
		await corner.waitFor();
		await page.keyboard.press('a');
		await corner.waitFor({ state: 'detached' });
		await hover('and the last');
		await corner.waitFor();
		await page.mouse.move(5, 5);
		await corner.waitFor({ state: 'detached' });
	});
	await check('the eye shows it as it will be pasted', async () => {
		await hover('and the next');
		await corner
			.getByRole('button', { name: 'See how it will look' })
			.click();
		await preview.waitFor();
		await preview
			.locator('[data-draft-page] strong')
			.getByText('One')
			.waitFor();
		await shot('preview');
		// a link of it does not take the app away
		expect(
			(await preview.locator('[data-draft-page] a[href]').count()) === 0,
			'its link can be followed',
		);
		await preview
			.getByRole('button', { name: 'Another, for the chat' })
			.click();
		await preview.getByRole('button', { name: 'As text' }).click();
		await preview.waitFor({ state: 'detached' });
		expect(
			(await clipboard()).text === 'Another, for the chat',
			'it is not the one that was chosen',
		);
	});
	await check('code and tables can do without it', async () => {
		await hover('and the next');
		await corner
			.getByRole('button', { name: 'See how it will look' })
			.click();
		await preview.getByText('Offer it for code and tables too').click();
		await page.emulateMedia({ colorScheme: 'light' });
		await shot('preview-light');
		await page.keyboard.press('Escape');
		await preview.waitFor({ state: 'detached' });
		await hover('│ 1');
		await page.waitForTimeout(400);
		expect((await corner.count()) === 0, 'the table has it still');
		await hover('and the next');
		await corner.waitFor();
		await shot('corner-light');
	});
	await check('the bar tells of the ones that are ready', async () => {
		// the same again is not news: it is told as a plan and as the end of its turn
		await answer(ANSWER);
		await answer(
			ANSWER.replace('One** row', 'One** fresh row').replace(
				'Another',
				'One more',
			),
		);

		const notice = page
			.locator('[data-agent-bar]')
			.getByRole('button', { name: '2 drafts ready' });

		await notice.waitFor();
		expect(
			(await notice.innerText()) === '2 drafts ready',
			'it has no words',
		);
		await shot('notice');
		await notice.click();
		await preview.waitFor();
		await page.keyboard.press('Escape');
		expect(
			(await notice.innerText()) === '2',
			'it still calls for attention',
		);
	});
	await check('and so does the one of an agent of Vektora', async () => {
		await startAgent(page);
		// it answers by its own name, which is not the one of its terminal
		await page.evaluate((text) => {
			globalThis.__vektoraAnswers({ id: 'demo-agent-1', text });
		}, ANSWER);
		await page
			.locator('[data-agent-bar]:visible')
			.getByRole('button', { name: '2 drafts ready' })
			.click();
		await preview.waitFor();
		await page.keyboard.press('Escape');
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok).length;

console.log(JSON.stringify({ failed, problems, results }, null, 2));
process.exit(failed || problems.length ? 1 : 0);
