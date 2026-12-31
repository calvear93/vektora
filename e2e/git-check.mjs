/*
 * Checks git in a real browser over the preview, whose repository is imitated: the
 * branches and their menu, the button of the remote, the ways to commit, what is put
 * aside, a merge that stops, and the history in its tab.
 *
 *   bun run dev
 *   PLAYWRIGHT_CORE=<folder> node e2e/git-check.mjs [url] [--shots <folder>]
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require(
	process.env.PLAYWRIGHT_CORE ??
		join(
			process.env.USERPROFILE ?? process.env.HOME ?? '',
			'.claude/skills/playwright/node_modules/playwright-core',
		),
);
const args = process.argv.slice(2);
const flag = args.indexOf('--shots');
const shots = flag === -1 ? null : args[flag + 1];
const url =
	args.find((arg, at) => arg.startsWith('http') && at !== flag + 1) ??
	'http://localhost:1420/?tabs=side';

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

try {
	const context = await browser.newContext({
		permissions: ['clipboard-read', 'clipboard-write'],
		viewport: { height: 860, width: 1440 },
	});
	const page = await context.newPage();

	page.setDefaultTimeout(4000);

	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const check = async (name, run) => {
		try {
			await run();
			results.push({ name, ok: true });
		} catch (error) {
			results.push({
				error: String(error).slice(0, 600),
				name,
				ok: false,
			});
			await shot(`failed-${results.length}`);
		}
	};
	const git = page.getByRole('region', { name: 'Git' });
	const ask = page.getByRole('alertdialog');
	const list = page.getByRole('dialog', { name: 'Branches' });
	const item = (name) => page.getByRole('menuitem', { exact: true, name });
	const branch = (name) =>
		git.getByRole('button', { exact: true, name: `Branch: ${name}` });

	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	// with other checks at once, it takes a while the first time
	await page.goto(url, { timeout: 20_000, waitUntil: 'networkidle' });
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await page.getByRole('tab').first().waitFor();
	await page.keyboard.press('Control+Shift+G');
	await branch('main').waitFor();
	await shot('01-panel');

	await check('a branch is found and gone to with the keyboard', async () => {
		await branch('main').click();
		await list.getByRole('button', { exact: true, name: 'main' }).waitFor();
		await shot('02-branches');
		expect(
			(await list
				.getByRole('button', { exact: true, name: 'origin/main' })
				.count()) === 0,
			'a branch and the one it follows are both listed',
		);
		await list.getByText('gone', { exact: true }).waitFor();
		await list.getByRole('textbox').fill('health');
		await page.keyboard.press('Enter');
		await ask.getByRole('button', { name: 'Switch branch' }).click();
		await branch('fix/health').waitFor();
	});

	await check('the menu of a branch renames and deletes it', async () => {
		await branch('fix/health').click();
		await list
			.getByRole('button', { name: 'Actions of feature/users' })
			.click();
		await shot('03-branch-menu');
		await item('Rename').click();

		const name = page.getByRole('textbox', { name: 'Name of the branch' });

		await name.fill('not a name');
		await page.keyboard.press('Enter');
		await page.getByText('Git does not take that name.').waitFor();
		await name.fill('feature/people');
		await page.keyboard.press('Enter');
		await page.getByText('Now it is feature/people').waitFor();

		await branch('fix/health').click();
		await list
			.getByRole('button', { exact: true, name: 'feature/people' })
			.click({ button: 'right' });
		await item('Delete').click();
		await ask.getByText('Delete feature/people?').waitFor();
		await ask.getByRole('button', { name: 'Delete' }).click();
		await page.getByText('feature/people was deleted').waitFor();
	});

	await check(
		'the button of the remote does what is worth doing',
		async () => {
			await git
				.getByRole('button', { name: 'More with the remote' })
				.click();
			await item('Fetch').click();
			await page
				.getByText('Up to date with the remote')
				.first()
				.waitFor();

			await branch('fix/health').click();
			await list
				.getByRole('button', { exact: true, name: 'main' })
				.click();
			await ask.getByRole('button', { name: 'Switch branch' }).click();
			await branch('main').waitFor();
			await git
				.getByRole('button', { exact: true, name: 'Push' })
				.click();
			await ask.getByText('Push main?').waitFor();
			await ask.getByRole('button', { name: 'Push' }).click();
			// nothing waits any more: it looks for news
			await git
				.getByRole('button', { exact: true, name: 'Fetch' })
				.waitFor();
		},
	);

	await check(
		'changes are put aside, and brought back or dropped',
		async () => {
			for (const name of ['first try', 'second try']) {
				if (name === 'second try') {
					await git
						.getByRole('button', {
							name: /^Apply: On main: first/u,
						})
						.click();
					await git.getByText('routes.ts').first().waitFor();
				}
				await git
					.getByRole('button', { name: 'More ways to commit' })
					.click();
				await item('Stash the changes').click();
				await page
					.getByRole('textbox', { name: /What are/u })
					.fill(name);
				await page.keyboard.press('Enter');
				await git
					.getByText(`On main: ${name}`, { exact: true })
					.waitFor();
			}

			await shot('04-stashes');
			await git
				.getByRole('button', { name: /^Drop: On main: second/u })
				.click();
			await ask.getByRole('button', { name: 'Drop' }).click();
			await git
				.getByText('On main: second try')
				.waitFor({ state: 'hidden' });
			await git
				.getByRole('button', {
					name: /^Apply and drop: On main: first/u,
				})
				.click();
			await git.getByText('routes.ts').first().waitFor();
			expect(
				(await git.getByRole('region', { name: 'Stashes' }).count()) ===
					0,
				'the stash is still listed',
			);
		},
	);

	await check('files are listed as a tree, whose folders close', async () => {
		const changes = git.getByRole('region', { name: 'Changes' });
		const button = (name) =>
			changes.getByRole('button', { exact: true, name });
		const file = changes.getByRole('button', { name: /routes\.ts/u });

		await button('Show as a tree').click();

		const folder = changes
			.locator('button[aria-expanded]')
			.filter({ hasText: 'src/api' })
			.first();

		await folder.waitFor();
		await shot('05-tree');
		await folder.focus();
		await page.keyboard.press('ArrowLeft');
		expect(
			(await folder.getAttribute('aria-expanded')) === 'false',
			'the arrow did not close the folder',
		);
		expect((await file.count()) === 0, 'a closed folder shows its files');
		await page.keyboard.press('ArrowRight');
		await file.first().waitFor();
		await folder.click({ button: 'right' });
		await item('Discard').waitFor();
		await page.keyboard.press('Escape');
		await button('Show as a list').click();
		await git
			.getByRole('region', { name: 'Changes' })
			.getByRole('button', { name: /routes\.ts/u })
			.first()
			.click({ button: 'right' });
		await item('Copy the path').click();
		expect(
			(await page.evaluate(() => navigator.clipboard.readText())) ===
				'src/api/routes.ts',
			'the path was not copied',
		);
	});

	await check('a merge that stops is told, and put back', async () => {
		await branch('main').click();
		await list
			.getByRole('button', { name: 'Actions of fix/health' })
			.waitFor();
		await list.getByRole('textbox').fill('feature/users');
		await page
			.getByRole('button', { name: /Create the branch feature\/users/u })
			.click();
		await branch('feature/users').waitFor();
		await branch('feature/users').click();
		await list.getByRole('button', { exact: true, name: 'main' }).click();
		await ask.getByRole('button', { name: 'Switch branch' }).click();
		await branch('main').click();
		await list
			.getByRole('button', { name: 'Actions of feature/users' })
			.click();
		await item('Merge into main').click();
		await ask.getByRole('button', { name: 'Merge' }).click();
		await git.getByText('Merge in progress').waitFor();
		await git.getByRole('region', { name: 'Conflicts' }).waitFor();
		await shot('06-conflict');
		expect(
			await git.getByRole('button', { name: 'Continue' }).isDisabled(),
			'it can go on with a conflict',
		);
		await git.getByRole('button', { name: 'Abort' }).click();
		await ask.getByRole('button', { name: 'Abort' }).click();
		await git.getByText('Merge in progress').waitFor({ state: 'hidden' });
	});

	await check('with nothing staged, everything is committed', async () => {
		await git.getByRole('button', { name: 'More ways to commit' }).click();
		await item('Amend the last commit').click();

		const amend = page.getByRole('dialog', {
			name: 'Amend the last commit',
		});

		expect(
			(await amend.getByRole('textbox').inputValue()).includes(
				'It says why in its body.',
			),
			'the message there was is not offered',
		);
		await page.keyboard.press('Escape');
		await amend.waitFor({ state: 'hidden' });

		const message = git.getByRole('textbox', { name: 'Commit message' });

		// nothing staged: the button says it takes everything
		const unstage = git.getByRole('button', { name: 'Unstage all' });

		if (await unstage.count()) await unstage.click();
		await message.fill('fix(api) 🐛: close the pool');
		await git.getByRole('button', { name: /^Commit all \(\d\)$/u }).click();
		await git.getByText('Nothing to commit').waitFor();
	});

	const card = page.locator('[data-commit-card]');

	await check('a branch tells where it is and its last commit', async () => {
		await page
			.getByRole('contentinfo')
			.getByRole('button', { name: /^Branch/u })
			.hover();
		await card.getByText('52 files changed').waitFor();
		await shot('06-branch-card');
		await page.mouse.move(700, 300);
		await card.waitFor({ state: 'hidden' });
	});

	await check(
		'a commit tells all it says, once the pointer rests',
		async () => {
			await git
				.getByRole('button', { name: 'History and branches' })
				.click();
			await page.getByRole('tab', { name: 'Git api' }).waitFor();

			const rows = page
				.getByRole('list', { name: 'Commits' })
				.getByRole('button');

			// going over them opens none
			for (const at of [0, 1, 2]) {
				await rows.nth(at).hover();
				await page.waitForTimeout(80);
			}
			expect((await card.count()) === 0, 'a card opened in passing');

			await card.waitFor();
			await card.getByText('8,495 insertions(+)').waitFor();
			await card.getByText('And goes on in another line.').waitFor();
			await shot('06-commit-card');
			await card.getByRole('button', { name: 'Copy the hash' }).click();
			expect(
				(await page.evaluate(() => navigator.clipboard.readText())) ===
					(await card.getAttribute('data-commit-card')),
				'the hash was not copied',
			);

			const box = await card.boundingBox();

			expect(
				box && box.x >= 0 && box.x + box.width <= 1440 && box.y >= 0,
				`the card is cut: ${JSON.stringify(box)}`,
			);
			await page.mouse.move(5, 5);
			await card.waitFor({ state: 'hidden' });
		},
	);

	await check('the history has a tab, with what a commit did', async () => {
		await git.getByRole('button', { name: 'History and branches' }).click();
		await page.getByRole('tab', { name: 'Git api' }).waitFor();

		const graph = page.getByRole('list', { name: 'Commits' });

		await graph.getByRole('button', { name: /read one user/u }).click();

		const detail = page.getByRole('complementary', {
			name: /^Commit c3d4/u,
		});

		await detail.getByText('It says why in its body.').waitFor();
		await detail.getByRole('button', { name: /routes\.ts/u }).waitFor();
		await shot('07-history');
		await page.keyboard.press('ArrowDown');
		await page
			.getByRole('complementary', { name: /^Commit b2c3/u })
			.waitFor();
		await graph
			.getByRole('button', { name: /docs: how to run/u })
			.click({ button: 'right', position: { x: 160, y: 10 } });
		await shot('08-commit-menu');
		await item('Copy the hash').click();
		expect(
			(await page.evaluate(() => navigator.clipboard.readText())) ===
				'e5f60718293a4b5c6d7e8f901234567890123456',
			'the hash was not copied',
		);
		await page.getByRole('textbox', { name: 'Find a commit' }).fill('ana');
		await graph
			.getByRole('button', { name: /docs: how to run/u })
			.waitFor({ state: 'hidden' });
		expect(
			(await graph.locator('li').count()) === 2,
			'wrong commits found',
		);
		await shot('09-history-found');
		await page.setViewportSize({ height: 700, width: 900 });
		await page.getByRole('textbox', { name: 'Find a commit' }).fill('');
		await shot('10-history-narrow');

		const wide = await page.evaluate(
			() => document.documentElement.scrollWidth > innerWidth,
		);

		expect(!wide, 'the window scrolls sideways');
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
