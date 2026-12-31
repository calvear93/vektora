#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that a plan of Claude
 * is corrected as a document: a piece is struck, replaced or commented from its menu or
 * its selection, each has its note, at the margin or under the text, and Claude is told
 * of all of them in the order of the plan. The core is imitated.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/plan-review-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { checks } from './check.lib.mjs';
import { startTerminal } from './start.lib.mjs';

const PLAN = `# Back and forward

Go back to what was in sight before, as VS Code does.

## Context

Today the only way back to the terminal is to look for its tab. With **twenty tabs** that takes several clicks.

> Git stays open on the way back: only the keyboard moves.

## Changes

1. Write \`visits.model.ts\`, pure, with the trail and its limits.
2. Note each place when what has the keyboard changes.
3. Add two buttons at the left of the search.
4. Keep the old keys as an alias for two versions.

\`\`\`ts
export type Visit = { paneId: string } | { view: string };
\`\`\`

| Action | Key |
| --- | --- |
| Back | Ctrl Alt Left |

## Checks

- Units of the trail: repeated, limit and closed places.
- A real browser.
`;

await checks(async ({ check, expect, page, shot }) => {
	const card = page.locator('section[data-ask]');
	const marks = card.locator('mark[data-plan-mark]');
	const notes = card.locator('[data-note]');
	const writer = card.locator('[data-plan-writer]');
	const answers = () =>
		page.evaluate(() =>
			globalThis.__vektoraClaudeTold.map(({ answer }) => answer),
		);
	const button = (name) => card.getByRole('button', { exact: true, name });
	const item = (name) => page.getByRole('menuitem', { exact: true, name });
	const step = (text) => card.locator('li', { hasText: text }).last();
	const asked = async () => {
		await page.evaluate(
			(plan) =>
				globalThis.__vektoraClaudeAsks({
					input: { plan },
					tool: 'ExitPlanMode',
				}),
			PLAN,
		);
		await card.getByRole('heading', { name: 'Back and forward' }).waitFor();
		await page.waitForTimeout(500);
	};
	const pick = async (locator, name) => {
		// a menu closes when what is under it scrolls
		await locator.scrollIntoViewIfNeeded();
		await page.waitForTimeout(150);
		await locator.click({ button: 'right', position: { x: 60, y: 10 } });
		await item(name).click();
		await page.getByRole('menu').waitFor({ state: 'detached' });
	};
	const write = async (text) => {
		await writer.locator('textarea:focus').waitFor();
		await page.keyboard.type(text);
		await page.keyboard.press('Enter');
		await writer.waitFor({ state: 'detached' });
	};
	/** Selects some words of the plan with the mouse, as a person does. */
	const select = async (words) => {
		const box = await card.locator('article').evaluate((root, wanted) => {
			const walker = document.createTreeWalker(
				root,
				NodeFilter.SHOW_TEXT,
			);

			while (walker.nextNode()) {
				const at = walker.currentNode.data.indexOf(wanted);

				if (at === -1) continue;

				const range = document.createRange();

				range.setStart(walker.currentNode, at);
				range.setEnd(walker.currentNode, at + wanted.length);
				walker.currentNode.parentElement.scrollIntoView({
					block: 'center',
				});

				const { bottom, left, right, top } =
					range.getBoundingClientRect();

				return { left, right, y: (top + bottom) / 2 };
			}
		}, words);

		await page.mouse.move(box.left + 1, box.y);
		await page.mouse.down();
		await page.mouse.move(box.right - 1, box.y, { steps: 6 });
		await page.mouse.up();
	};

	await startTerminal(page);
	// the panel at its side leaves the room of a person with none open
	await page.keyboard.press('Control+Alt+B').catch(() => {});
	await asked();

	await check('a step is struck, and the code of it too', async () => {
		await pick(step('Keep the old keys'), 'Remove');
		expect(
			(await marks.evaluateAll((all) =>
				all.map((one) => one.textContent).join(''),
			)) === 'Keep the old keys as an alias for two versions.',
			'something else was struck',
		);
		await pick(card.locator('pre'), 'Remove');
		expect(
			(await card.locator('pre mark').count()) > 0,
			'the code is not struck',
		);
		await button('Undo the last mark').click();
		expect(
			(await card.locator('pre mark').count()) === 0,
			'it was not undone',
		);
		await card.getByText('1 correction', { exact: true }).waitFor();
	});

	await check('a selection is replaced, from its bar', async () => {
		await select('twenty tabs');
		await card
			.getByRole('toolbar', { name: 'What to do with the selection' })
			.waitFor();
		await shot('01-selection');
		await page
			.getByRole('toolbar', { name: 'What to do with the selection' })
			.getByRole('button', { name: /^Replace/u })
			.click();
		await write('thirty tabs');
		expect(
			(await card.locator('ins').textContent()) === 'thirty tabs',
			'what takes its place is not seen',
		);
	});

	await check('and commented with a key', async () => {
		await select('left of the search');
		await page.waitForTimeout(100);
		await page.keyboard.press('c');
		await write('Do they fit in a narrow window?');
		await page.waitForTimeout(250);
		await shot('02-marks');
	});

	await check('the notes are beside what they are about', async () => {
		const found = await card.evaluate((node) =>
			[...node.querySelectorAll('aside [data-note]')].map((note) => {
				const mark = node.querySelector(
					`mark[data-plan-mark="${note.dataset.note}"]`,
				);

				return {
					bottom: note.getBoundingClientRect().bottom,
					far:
						note.getBoundingClientRect().top -
						mark.getBoundingClientRect().top,
					top: note.getBoundingClientRect().top,
				};
			}),
		);

		expect(found.length === 3, `there are ${found.length} at the margin`);
		for (const [at, { bottom, far }] of found.entries()) {
			expect(far >= -2 && far < 90, `one is ${far} px away`);
			if (found[at + 1])
				expect(found[at + 1].top > bottom, 'one is over another');
		}
	});

	await check('one is changed from its note, and Escape leaves', async () => {
		await notes
			.filter({ hasText: 'thirty tabs' })
			.locator('button')
			.first()
			.click();
		await write('fifty tabs');
		expect(
			(await card.locator('ins').textContent()) === 'fifty tabs',
			'it did not change',
		);
		await pick(step('A real browser'), 'Comment…');
		await writer.locator('textarea:focus').waitFor();
		await page.keyboard.press('Escape');
		await writer.waitFor({ state: 'detached' });
		expect((await notes.count()) === 3, 'it was kept');
		expect(await card.isVisible(), 'Escape took the card away');
	});

	await check('the box is centred, and of one height', async () => {
		const found = await card.evaluate((node) => {
			const heights = [...node.querySelectorAll('form button')].map(
				(one) => Math.round(one.getBoundingClientRect().height),
			);
			const box = node
				.querySelector('form textarea')
				.getBoundingClientRect();
			const own = node.getBoundingClientRect();

			return {
				heights: [...new Set(heights)],
				off: Math.abs(
					box.left + box.width / 2 - own.left - own.width / 2,
				),
			};
		});

		expect(found.heights.length === 1, `the heights are ${found.heights}`);
		expect(found.off < 2, `it is ${found.off} px off`);
	});

	await check('with little room, notes go under the text', async () => {
		await page.setViewportSize({ height: 780, width: 860 });
		await page.waitForTimeout(500);
		expect((await card.locator('aside').count()) === 0, 'a margin is left');
		expect(
			await step('left of the search').locator('[data-note]').isVisible(),
			'the comment is not under its step',
		);
		await shot('03-narrow');
		await page.setViewportSize({ height: 860, width: 1440 });
		await page.waitForTimeout(400);
	});

	await check('what was marked is there after going away', async () => {
		await page.keyboard.press('Control+Shift+T');
		await card.waitFor({ state: 'detached' });
		await page.locator('[data-visit="back"]').click();
		await notes.first().waitFor();
		expect((await notes.count()) === 3, 'some were lost');
		// drawn anew in another theme, they are still over the text
		await page.evaluate(() => {
			document.documentElement.dataset.theme =
				document.documentElement.dataset.theme === 'dark'
					? 'light'
					: 'dark';
		});
		await page.waitForTimeout(400);
		expect((await card.locator('ins').count()) === 1, 'the page lost them');
		await shot('04-theme');
	});

	await check('Claude is told of all, in the order of the plan', async () => {
		const field = card.locator('form textarea');

		await field.fill('And add a test.');
		await button('See the message').click();

		const dialog = page.getByRole('dialog', {
			name: 'What Claude is told',
		});

		await dialog.waitFor();
		await page.waitForTimeout(300);
		await shot('05-message');
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'hidden' });
		expect(await card.isVisible(), 'Escape folded the card');
		await button('Send 3 corrections').click();
		await card.waitFor({ state: 'detached' });

		const { kind, message } = (await answers()).at(-1);
		const wanted = [
			'Correct the plan before going on:',
			'',
			'1. Replace “twenty tabs” with “fifty tabs”',
			'2. About “left of the search”: Do they fit in a narrow window?',
			'3. Remove: “Keep the old keys as an alias for two versions.”',
			'',
			'And add a test.',
		].join('\n');

		expect(kind === 'deny', `it is ${kind}`);
		expect(message === wanted, `it says ${JSON.stringify(message)}`);
	});

	await check(
		'a whole part goes, and it is left to the terminal',
		async () => {
			// it is asked in the last terminal
			await page.locator('[data-visit=\"forward\"]').click();
			await page.waitForTimeout(300);
			await asked();
			await pick(
				card.getByRole('heading', { name: 'Changes' }),
				'Remove the whole section',
			);
			expect(
				(
					await marks.evaluateAll((all) =>
						all.map((one) => one.textContent).join(' '),
					)
				).includes('Ctrl Alt Left'),
				'its table was left',
			);
			await page.waitForTimeout(250);
			await shot('06-section');
			await button('Answer in the terminal').click();
			await card.waitFor({ state: 'detached' });
			// folded, to come back to: nothing was answered here
			await page.locator('button[data-ask]').waitFor();
		},
	);
});
