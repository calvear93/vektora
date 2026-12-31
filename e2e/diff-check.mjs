#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), where changes are
 * looked at: the two versions across from each other, what is staged, discarded and
 * undone by parts and by lines, the file edited in place, and what is written about it
 * for an agent. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/diff-check.mjs [--shots <dir>]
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
	const viewer = page.locator('[data-diff-viewer]');
	const after = page.getByRole('textbox', { name: /^After: / });
	const before = page.getByRole('textbox', { name: /^Before: / });
	const undo = page.getByRole('button', { name: 'Undo the last one' });
	const take = page.getByRole('button', { name: 'Stage this change' });
	const open = (section, name) =>
		git
			.getByRole('region', { name: section })
			.locator(`button[title^="${name}: "]`)
			.click();
	const line = (editor, text) =>
		editor.locator('.cm-line').filter({ hasText: text }).first();
	const topOf = async (locator) => (await locator.boundingBox()).y;

	page.setDefaultTimeout(6000);
	page.on('pageerror', ({ message }) => problems.push(`page: ${message}`));
	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	await page.goto(url, { waitUntil: 'load' });
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await page.locator('.xterm').first().waitFor();
	await page.keyboard.press('Control+Shift+G');

	await check(
		'a change opens in a tab, each line across from its own',
		async () => {
			await open('Changes', 'src/api/routes.ts');
			await viewer.waitFor();
			await line(after, '/sessions').waitFor();
			await page.waitForTimeout(300);

			for (const text of ["'/health'", "'/sessions'", '];'])
				expect(
					Math.abs(
						(await topOf(line(before, text))) -
							(await topOf(line(after, text))),
					) < 1,
					`${text} is not across from itself`,
				);
			expect((await take.count()) === 2, 'there are not two changes');
			await shot('01-split');
		},
	);

	await check(
		'what is taken away is folded, and opens and folds',
		async () => {
			const bar = viewer.getByRole('button', { name: '2 removed lines' });
			const across = async () => {
				await page.waitForTimeout(150);
				expect(
					Math.abs(
						(await topOf(line(before, 'Lists users'))) -
							(await topOf(line(after, 'Lists users'))),
					) < 1,
					'the lines under it are not across from each other',
				);
			};
			const title = line(before, '# Sessions API');

			await open('Changes', 'README.md');
			const take = async () => {
				await line(after, '# Sessions API').click();
				await page.keyboard.press('Home');
				await page.keyboard.press('Shift+ArrowDown');
				await page.keyboard.press('Shift+ArrowDown');
				await page.keyboard.press('Delete');
				await bar.waitFor();
			};
			// what was typed is undone in the way of looking it was typed in
			const giveBack = async () => {
				await line(after, 'Lists users').click();
				await page.keyboard.press('Control+Z');
				await bar.waitFor({ state: 'detached' });
			};

			await take();
			expect((await title.count()) === 0, 'it is not folded');
			await across();
			await shot('removed-split');
			await bar.click();
			await title.waitFor();
			await across();
			await bar.click();
			await title.waitFor({ state: 'detached' });
			await giveBack();
			await page.getByRole('radio', { name: 'Unified' }).check();
			await take();
			await shot('removed-unified');
			await bar.click();
			await viewer.getByText('# Sessions API').waitFor();
			await shot('removed-open');
			await giveBack();
			await page.getByRole('radio', { name: 'Side by side' }).check();
			await open('Changes', 'src/api/routes.ts');
			await line(after, "'/sessions'").waitFor();
			await page.waitForTimeout(300);
		},
	);

	await check('the keys go from a change to the next', async () => {
		await after.click();
		await page.keyboard.press('F7');
		await page.getByText('1 of 2', { exact: true }).waitFor();
		await page.keyboard.press('F7');
		await page.getByText('2 of 2', { exact: true }).waitFor();
		await page.keyboard.press('Shift+F7');
		await page.getByText('1 of 2', { exact: true }).waitFor();
	});

	await check('a part is staged, and undone', async () => {
		await take.first().click();
		await git
			.getByRole('region', { name: 'Staged' })
			.locator('button[title^="src/api/routes.ts: "]')
			.waitFor();
		await page.waitForFunction(
			() =>
				document.querySelectorAll('[aria-label="Stage this change"]')
					.length === 1,
		);
		await undo.click();
		await page.waitForFunction(
			() =>
				document.querySelectorAll('[aria-label="Stage this change"]')
					.length === 2,
		);
	});

	await check('chosen lines are staged on their own', async () => {
		// the line that is new, and not the one that changed over it
		await line(after, "'/users/:id'").click({ clickCount: 3 });
		await shot('02-lines');
		await page.getByRole('button', { name: 'Stage lines' }).click();
		await page.waitForFunction(() =>
			[
				...document.querySelectorAll(
					'[aria-label^="Before: "] .cm-line',
				),
			].some((element) => element.textContent.includes("'/users/:id'")),
		);
		expect(
			!(await before.innerText()).includes('listUsers'),
			'the other line went with it',
		);
		await undo.click();
		await page.waitForFunction(
			() =>
				![
					...document.querySelectorAll(
						'[aria-label^="Before: "] .cm-line',
					),
				].some((element) =>
					element.textContent.includes("'/users/:id'"),
				),
		);
	});

	await check('a part is discarded, and comes back', async () => {
		await page
			.getByRole('button', { name: 'Discard this change' })
			.first()
			.click();
		await page.waitForFunction(
			() =>
				!document
					.querySelector('[aria-label^="After: "]')
					.textContent.includes('./users.ts'),
		);
		await undo.click();
		await page.waitForFunction(() =>
			document
				.querySelector('[aria-label^="After: "]')
				.textContent.includes('./users.ts'),
		);
	});

	await check(
		'the file is edited beside what it was, and saved',
		async () => {
			await line(after, '];').click({ position: { x: 70, y: 8 } });
			await page.keyboard.press('End');
			await page.keyboard.type(' // the end');
			await page.getByText('The file can be edited here').waitFor();
			await page.waitForFunction(
				() =>
					document.querySelectorAll(
						'[aria-label="Stage this change"]',
					).length === 3,
			);
			await shot('03-edited');
			await page.keyboard.press('Control+S');
			await page
				.getByText('The file can be edited here')
				.waitFor({ state: 'hidden' });
			expect(
				(await after.innerText()).includes('// the end'),
				'what was typed is gone',
			);
			await undo.click();
			await page.waitForFunction(
				() =>
					document.querySelectorAll(
						'[aria-label="Stage this change"]',
					).length === 2,
			);
		},
	);

	await check('what is written about a line is shown under it', async () => {
		await line(after, "'/users'").click({ clickCount: 3 });
		await page
			.getByRole('button', { exact: true, name: 'Comment' })
			.click();
		await page
			.getByRole('textbox', { name: 'What should change' })
			.fill('Page the list.');
		await page.keyboard.press('Enter');
		await page.getByText('Page the list.').waitFor();
		await page.waitForTimeout(200);
		expect(
			Math.abs(
				(await topOf(line(before, '];'))) -
					(await topOf(line(after, '];'))),
			) < 1,
			'the lines under the comment are not across from each other',
		);
		await page.getByText('Open an agent to hand it the comments').waitFor();
		await shot('04-comment');
	});

	await check('as one text, what went is over what came', async () => {
		await page
			.getByRole('radio', { name: 'Unified' })
			.check({ force: true });
		await page.locator('[data-diff-viewer="unified"]').waitFor();
		await page.waitForTimeout(300);
		expect((await before.count()) === 0, 'there are still two texts');
		expect(
			(await topOf(line(viewer, 'sessions, users'))) <
				(await topOf(line(viewer, "'./users.ts'"))),
			'what went is not over what came',
		);
		await page.getByText('Page the list.').waitFor();
		await shot('05-unified');
		await page
			.getByRole('radio', { name: 'Side by side' })
			.check({ force: true });
	});

	await check('the files are gone through, and said to be seen', async () => {
		await page.getByRole('button', { name: 'List of files' }).click();
		await page
			.getByRole('button', { name: 'Seen: routes.ts' })
			.first()
			.click();
		await page.getByText(/^1 of \d seen$/u).waitFor();
		// on its first line: the comment is somewhere in the middle
		await line(after, './health').click();
		await page.keyboard.press('Alt+PageDown');
		await page.getByRole('textbox', { name: 'After: README.md' }).waitFor();
		await shot('06-files');
	});

	await check(
		'from a file to another, a change is always there',
		async () => {
			await page.evaluate(() => {
				globalThis.__blanks = 0;
				globalThis.__looking = true;

				const look = () => {
					if (!document.querySelector('[data-diff-viewer]'))
						globalThis.__blanks += 1;
					if (globalThis.__looking) requestAnimationFrame(look);
				};

				requestAnimationFrame(look);
			});

			for (const key of ['PageUp', 'PageUp', 'PageDown', 'PageDown']) {
				await page.keyboard.press(`Alt+${key}`);
				await page.waitForTimeout(250);
			}

			const blanks = await page.evaluate(() => {
				globalThis.__looking = false;

				return globalThis.__blanks;
			});

			expect(blanks === 0, `${blanks} frames had no change on show`);
		},
	);

	await check('the history of a file, and who wrote its lines', async () => {
		await open('Changes', 'src/api/routes.ts');
		await after.waitFor();

		const menu = page.getByRole('button', {
			name: 'Options of the comparison',
		});

		await menu.click();
		await page
			.getByRole('menuitemcheckbox', { name: 'Who wrote each line' })
			.click();
		await viewer
			.locator('.cm-authorName', { hasText: 'You' })
			.first()
			.waitFor();
		await shot('07-authors');
		await menu.click();
		await page
			.getByRole('menuitem', { name: 'History of the file' })
			.click();

		const history = page.getByRole('region', {
			name: 'History of the file',
		});

		await history.getByRole('button', { name: /read one user/u }).click();
		await page.getByText('Commit c3d4e5f').first().waitFor();
		expect((await take.count()) === 0, 'a commit can be staged');
		await shot('08-history');
	});

	await check(
		'the comments are left written in an agent, not sent',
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
			await quick('Start Incidents');
			await page
				.locator('[data-mood="idle"]')
				.first()
				.waitFor({ timeout: 15_000 });
			await page.getByRole('tab', { name: /Diff/u }).click();
			await page
				.getByRole('button', { name: 'Write to the agent' })
				.click();
			await page.getByText(/^It is written in /u).waitFor();
			await viewer.waitFor({ state: 'hidden' });
			await page
				.locator('.xterm-rows')
				.getByText('Page the list.')
				.first()
				.waitFor();
			await shot('09-agent');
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
