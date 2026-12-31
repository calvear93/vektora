// @ts-check
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the side bars
 * whose views move from one to the other, the tree of files and the viewers of code
 * and Markdown. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/files-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { applySettings, goToSetting } from './start.lib.mjs';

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

let onFail = null;

const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		await onFail?.(name);
		results.push({
			error: String(error).split('\n').slice(0, 3).join(' '),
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
		viewport: { height: 780, width: 1280 },
	});
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	onFail = (name) => shot(`failed-${name.slice(0, 20).trim()}`);

	const bar = (side) => page.locator(`aside[data-side="${side}"]`);
	const view = (side) =>
		bar(side)
			.locator('section[data-view]')
			.first()
			.getAttribute('data-view');
	const tree = () => page.getByRole('tree');
	const item = (name) => tree().getByRole('treeitem', { exact: true, name });
	const tabs = () => page.getByRole('tab');
	const menu = (name) => page.getByRole('menu', { name });

	page.setDefaultTimeout(8000);

	page.on('console', (message) => {
		// a page that is previewed is told its script was not run: that is the point
		if (
			message.type() === 'error' &&
			!message.text().includes("'about:srcdoc'")
		)
			problems.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await page.goto(url, { waitUntil: 'networkidle' });
	// a window opens on its home view: the checks start from a terminal
	await page.getByRole('button', { name: /^New terminal/u }).click();
	await page.getByRole('tab').first().waitFor();
	// the checks below were written for the tabs along the title bar
	await page.getByRole('button', { name: 'Search or run a command' }).click();
	await page.getByRole('combobox').fill('tabs at the top');
	await page.keyboard.press('Enter');
	await page.locator('header').first().getByRole('tab').first().waitFor();

	await check(
		'each side bar shows one of its views, and a shortcut closes and opens the files',
		async () => {
			expect(
				(await view('right')) === 'agents',
				'the right bar starts on its agents',
			);
			// the files are closed until asked for: the tabs are what is at the left
			expect(
				(await bar('left').getAttribute('data-open')) === null,
				'the left bar starts open',
			);
			await page.keyboard.press('Control+Shift+E');
			await page.locator('aside[data-side="left"][data-open]').waitFor();
			await tree().waitFor();
			expect(
				(await view('left')) === 'files',
				'the left bar is on the files',
			);
			await shot('01-files');
			// the same key closes the bar, and opens it again
			await page.keyboard.press('Control+Shift+E');
			await page.waitForFunction(() =>
				document
					.querySelector('aside[data-side="left"]')
					?.hasAttribute('inert'),
			);
			await page.keyboard.press('Control+Shift+E');
			await tree().waitFor();
		},
	);

	await check('a view moves to the other bar from its menu', async () => {
		await bar('right')
			.getByRole('button', { exact: true, name: 'Git' })
			.click({ button: 'right' });
		await menu('Git')
			.getByRole('menuitem', { name: 'Move to the left bar' })
			.click();
		await bar('left')
			.getByRole('button', { exact: true, name: 'Git' })
			.waitFor();
		expect((await view('left')) === 'git', 'the left bar shows git');
		expect(
			(await bar('right')
				.getByRole('button', { exact: true, name: 'Git' })
				.count()) === 0,
			'git left the right bar',
		);
		await shot('02-git-left');
	});

	await check(
		'a view moves back by dragging its icon to the other half',
		async () => {
			const box = await bar('left')
				.getByRole('button', { exact: true, name: 'Git' })
				.boundingBox();

			await page.mouse.move(
				box.x + box.width / 2,
				box.y + box.height / 2,
			);
			await page.mouse.down();
			await page.mouse.move(600, 300, { steps: 6 });
			await page.mouse.move(1100, 300, { steps: 6 });
			await page.getByText('Right bar').first().waitFor();
			await shot('03-dragging');
			await page.mouse.up();
			await bar('right')
				.getByRole('button', { exact: true, name: 'Git' })
				.waitFor();
			expect((await view('right')) === 'git', 'the right bar shows git');
		},
	);

	await check(
		'the edge of a bar sets its width, with the pointer and the keys',
		async () => {
			const handle = bar('left').getByRole('separator');
			const before = (await bar('left').boundingBox()).width;

			await handle.focus();
			await page.keyboard.press('ArrowRight');
			await page.keyboard.press('ArrowRight');
			await page.waitForTimeout(350);

			const after = (await bar('left').boundingBox()).width;

			expect(
				Math.round(after - before) === 32,
				`the bar grew by ${after - before}`,
			);
		},
	);

	await check(
		'the tree opens folders, with the pointer and with the keys',
		async () => {
			await item('src').click();
			await item('api').waitFor();
			await item('src').focus();
			await page.keyboard.press('ArrowDown');
			await page.keyboard.press('ArrowRight');
			await item('routes.ts').waitFor();
			await page.keyboard.press('ArrowLeft');
			await item('routes.ts').waitFor({ state: 'detached' });
			await page.keyboard.press('ArrowRight');
			expect(
				(await item('.gitignore').count()) === 0,
				'hidden files stay out',
			);
			await shot('04-tree');
		},
	);

	await check(
		'one click looks at a file, and the next look takes its tab',
		async () => {
			const before = await tabs().count();

			await item('routes.ts').click();
			await page.locator('[data-code-viewer] .cm-content').waitFor();
			expect((await tabs().count()) === before + 1, 'the file has a tab');
			await item('health.ts').click();
			await page.getByText("'ok'").waitFor();
			expect(
				(await tabs().count()) === before + 1,
				'the look took the same tab',
			);
			// two clicks keep it: the next look has a tab of its own
			await item('health.ts').dblclick();
			await item('users.ts').click();
			await page.getByText('listUsers').first().waitFor();
			expect(
				(await tabs().count()) === before + 2,
				'the kept file stayed',
			);
			await shot('05-code');
		},
	);

	await check(
		'a file is read-only until asked, then it is changed and saved',
		async () => {
			const content = page.locator('[data-code-viewer] .cm-content');

			await content.click();
			await page.keyboard.type('zzz');
			expect(
				!(await content.innerText()).includes('zzz'),
				'read-only takes no typing',
			);
			await page
				.getByRole('button', { exact: true, name: 'Edit' })
				.click();
			await content.click();
			await page.keyboard.press('Control+Home');
			await page.keyboard.type('// changed\n');
			await page
				.getByText('Not saved', { exact: true })
				.first()
				.waitFor();
			await shot('06-editing');
			await page.keyboard.press('Control+S');
			await page
				.getByText('Not saved', { exact: true })
				.first()
				.waitFor({ state: 'detached' });
			// read again from the core, it has what was saved
			await item('health.ts').dblclick();
			await item('users.ts').dblclick();
			expect(
				(await content.innerText()).includes('// changed'),
				'the file kept the change',
			);
		},
	);

	await check(
		'saving over a file that changed on disk asks which stays',
		async () => {
			const content = page.locator('[data-code-viewer] .cm-content');
			const dialog = page.getByRole('alertdialog', {
				name: 'users.ts changed on disk',
			});
			const unsaved = page
				.getByText('Not saved', { exact: true })
				.first();
			/** Writes the file as an agent would, behind the editor. */
			const writeOutside = (text) =>
				page.evaluate((next) => {
					const root = globalThis.__vektoraFilesRoot;

					globalThis.__vektoraWriteOutside(
						`${root}/src/api/users.ts`,
						next,
					);
				}, text);

			await content.click();
			await page.keyboard.type('// mine ');
			await writeOutside('export const theirs = 1;\n');
			await page.keyboard.press('Control+S');
			await dialog.waitFor();
			await shot('06-changed-on-disk');
			// what the other wrote is taken, and mine is let go
			await dialog
				.getByRole('button', { name: 'Reload from disk' })
				.click();
			await content.getByText('theirs').waitFor();
			await unsaved.waitFor({ state: 'detached' });
			expect(
				!(await content.innerText()).includes('// mine'),
				'what was typed stayed after the file was read again',
			);

			await content.click();
			await page.keyboard.type('// mine ');
			await writeOutside('export const theirs = 2;\n');
			await page.keyboard.press('Control+S');
			await dialog
				.getByRole('button', { name: 'Save mine over it' })
				.click();
			await unsaved.waitFor({ state: 'detached' });
			expect(
				(await content.innerText()).includes('// mine'),
				'what was typed was not what stayed',
			);
			// saved once more, nothing changed outside: it is not asked again
			await dialog.waitFor({ state: 'hidden' });
			await content.click();
			await page.keyboard.type('x');
			await unsaved.waitFor();
			await page.keyboard.press('Control+S');
			await unsaved.waitFor({ state: 'detached' });
			expect(
				(await dialog.count()) === 0,
				'it asked with nothing to ask',
			);
		},
	);

	await check(
		'closing the window with changes asks, and can save them first',
		async () => {
			const content = page.locator('[data-code-viewer] .cm-content');
			const dialog = page.getByRole('alertdialog');
			const isClosed = () =>
				page.evaluate(() => globalThis.__vektoraClosed === true);

			await content.click();
			await page.keyboard.type('// kept ');
			await page
				.getByRole('button', { exact: true, name: 'Close' })
				.click();
			await dialog.waitFor();
			expect(
				/users\.ts[\s\S]*Not saved/u.test(await dialog.innerText()),
				'the question names what is not saved',
			);
			await shot('07-unsaved-window');
			await dialog.getByRole('button', { name: 'Cancel' }).click();
			expect(!(await isClosed()), 'the window stayed');

			await page
				.getByRole('button', { exact: true, name: 'Close' })
				.click();
			await dialog
				.getByRole('button', { name: 'Save and close' })
				.click();
			await page.waitForFunction(
				() => globalThis.__vektoraClosed === true,
			);
			// the check goes on in the same page: it is a window again
			await page.evaluate(() => {
				globalThis.__vektoraClosed = false;
			});
		},
	);

	await check('closing a file with changes asks first', async () => {
		const content = page.locator('[data-code-viewer] .cm-content');
		const before = await tabs().count();

		await content.click();
		await page.keyboard.type('// draft ');
		await page.keyboard.press('Control+Shift+W');

		const dialog = page.getByRole('alertdialog');

		await dialog.waitFor();
		await shot('07-unsaved');
		await dialog.getByRole('button', { name: 'Cancel' }).click();
		expect((await tabs().count()) === before, 'the tab stayed');
		await page.keyboard.press('Control+Shift+W');
		await dialog
			.getByRole('button', { name: 'Close without saving' })
			.click();
		await page.waitForFunction(
			(count) =>
				document.querySelectorAll('[role="tab"]').length === count - 1,
			before,
		);
	});

	await check(
		'Markdown shows its page, its source or both, and its links open files',
		async () => {
			await item('README.md').dblclick();

			const preview = page
				.getByRole('document', { name: 'Preview of README.md' })
				.or(page.getByLabel('Preview of README.md'));

			await preview.first().waitFor();
			await preview
				.first()
				.getByRole('heading', { name: 'API' })
				.waitFor();
			await preview.first().getByRole('table').waitFor();
			await shot('08-markdown');
			await page.getByRole('radio', { name: 'Split' }).click();
			await page.locator('[data-code-viewer] .cm-content').waitFor();
			await shot('09-markdown-split');
			await preview
				.first()
				.getByRole('link', { name: 'the routes' })
				.click();
			await page.getByText('readUser').first().waitFor();
		},
	);

	await check('go to file finds a file by its name', async () => {
		await page.keyboard.press('Control+P');

		const field = page.getByRole('combobox', { name: 'Search' });

		await field.fill('todo');
		await page.getByRole('option', { name: /todo\.txt/u }).waitFor();
		await shot('10-go-to-file');
		await page.keyboard.press('Enter');
		await field.waitFor({ state: 'detached' });
		await page.getByText('read one user').first().waitFor();
	});

	await check(
		'a file is created, renamed and sent to the bin from the tree',
		async () => {
			await item('notes').click({ button: 'right' });
			await menu('notes')
				.getByRole('menuitem', { name: 'New file' })
				.click();

			const prompt = page.getByRole('dialog', { name: 'New file' });

			await prompt.getByRole('textbox').fill('ideas.md');
			await prompt.getByRole('button', { name: 'Create' }).click();
			await item('ideas.md').waitFor();
			// the new file opens in its editor first
			await page.getByRole('tab', { name: /ideas\.md/u }).waitFor();
			await page.getByLabel('Preview of ideas.md').waitFor();
			await page.waitForTimeout(300);
			await item('ideas.md').focus();
			await page.keyboard.press('F2');

			const rename = page.getByRole('dialog', {
				name: 'Rename ideas.md',
			});

			await rename.getByRole('textbox').fill('plans.md');
			await rename.getByRole('button', { name: 'Rename' }).click();
			await item('plans.md').waitFor();
			expect(
				(await page
					.getByRole('tab', { name: /plans\.md/u })
					.count()) === 1,
				'its tab followed the name',
			);
			// the dialog gives the keyboard back as it closes
			await page.waitForTimeout(300);
			await item('plans.md').focus();
			await page.keyboard.press('Delete');
			await page
				.getByRole('alertdialog')
				.getByRole('button', { name: 'Delete' })
				.click();
			await item('plans.md').waitFor({ state: 'detached' });
			await shot('11-tree-after');
		},
	);

	await check('a change is shown side by side or as one text', async () => {
		// the shortcut closes the view when it is the one on show
		if (
			(await bar('right').getAttribute('inert')) !== null ||
			(await view('right')) !== 'git'
		)
			await page.keyboard.press('Control+Shift+G');

		const git = page.getByRole('region', { name: 'Git' });

		await git.getByRole('button', { name: /^M\s*routes\.ts/u }).click();

		const dialog = page.getByRole('group', { name: /Changes of/u });
		const viewer = dialog.locator('[data-diff-viewer]');

		await viewer.getByText('handler: listUsers').first().waitFor();
		expect(
			(await viewer.getAttribute('data-diff-viewer')) === 'split',
			'side by side at first',
		);
		expect(
			(await viewer.locator('.cm-editor').count()) === 2,
			'two editors, one for each version',
		);
		// what was taken out is on the left only
		await viewer
			.locator('.cm-editor')
			.first()
			.getByText('handler: users')
			.waitFor();
		await shot('13-diff-split');
		await dialog
			.getByRole('radio', { name: 'Unified' })
			.check({ force: true });
		await dialog
			.locator('[data-diff-viewer="unified"]')
			.getByText('handler: users')
			.waitFor();
		await shot('14-diff-unified');
		await dialog
			.getByRole('radio', { name: 'Side by side' })
			.check({ force: true });
		await page
			.getByRole('tab', { name: /^Diff/u })
			.click({ button: 'middle' });
		await dialog.waitFor({ state: 'detached' });
	});

	await check(
		'the branches show the graph of their commits, and a commit its files',
		async () => {
			const git = page.getByRole('region', { name: 'Git' });

			await git
				.getByRole('button', { name: 'History and branches' })
				.click();

			const graph = page.getByRole('list', { name: 'Commits' });

			await graph
				.getByRole('button', { name: /Merge branch/u })
				.waitFor();
			expect(
				(await graph.locator('li').count()) >= 6,
				'every commit has a row',
			);
			// the merge sends a line to each of its two parents
			expect(
				(await graph
					.locator('li', { hasText: 'Merge branch' })
					.first()
					.locator('svg path')
					.count()) >= 3,
				'the merge has its lines',
			);
			await shot('15-branches');
			await graph.getByRole('button', { name: /read one user/u }).click();
			await page
				.getByRole('complementary', { name: /^Commit c3d4/u })
				.getByRole('button', { name: /users\.ts/u })
				.click();

			const diff = page.getByRole('group', { name: /Changes of/u });

			await diff
				.getByText(/Commit c3d4e5f/u)
				.first()
				.waitFor();
			await diff
				.locator('[data-diff-viewer]')
				.getByText('readUser')
				.first()
				.waitFor();
			await shot('16-commit-diff');
			await page
				.getByRole('tab', { name: /^Diff/u })
				.click({ button: 'middle' });
			await diff.waitFor({ state: 'detached' });
		},
	);

	await check(
		'a DBML file is drawn as a diagram, and an HTML file as its page',
		async () => {
			await item('docs').click();
			await item('schema.dbml').dblclick();

			const diagram = page.getByLabel('Preview of schema.dbml');

			await diagram.getByText('sessions').first().waitFor();
			await diagram.getByText('user_id').first().waitFor();
			expect(
				(await diagram.locator('path[class*="curve"]').count()) === 1,
				'the relation is drawn',
			);
			await shot('17-dbml');
			await page.getByRole('radio', { name: 'Split' }).click();
			await page
				.locator('[data-code-viewer]')
				.getByText('Table users')
				.first()
				.waitFor();
			await item('status.html').dblclick();

			const frame = page.frameLocator('iframe[data-html-page]');

			await frame.getByRole('heading', { name: 'API status' }).waitFor();
			// its scripts run, set apart: they reach nothing of the app
			expect(
				(await page.title()) !== 'ran' &&
					(await page.evaluate(() => document.body.dataset.ran)) ===
						undefined,
				'its script reached the app',
			);
			await shot('18-html');
		},
	);

	// what is done there is checked by http-check
	await check(
		'a .http file, and a new request, open in the client of APIs',
		async () => {
			const client = page.locator('[data-api-client]:visible');

			await item('users.http').dblclick();
			await client
				.getByRole('button', { name: 'Send List the users' })
				.waitFor();
			await shot('19-http');
			await page.keyboard.press('Control+Shift+P');
			await page
				.getByRole('combobox', { name: 'Search' })
				.fill('new http');
			await page
				.getByRole('option', { name: 'New HTTP request' })
				.click();
			await client
				.getByRole('button', { name: 'Send New request' })
				.waitFor();
			// back where the files are those of the project
			await tabs().first().click();
		},
	);

	await check(
		'the status bar counts the words of a file, and of what is selected',
		async () => {
			await tree()
				.getByRole('treeitem', { exact: true, name: 'README.md' })
				.click();

			const count = page.locator('footer').getByText(/^[\d.,]+ words$/u);

			await count.waitFor();

			const whole = Number.parseInt(
				(await count.innerText()).replaceAll(/[.,]/gu, ''),
				10,
			);

			expect(whole > 1, `it counts ${whole} words`);
			// a selection is counted instead of the whole file
			await page.evaluate(() => {
				const heading = document.querySelector(
					'main h1, main p, [data-code-viewer] .cm-line',
				);
				const range = document.createRange();

				range.selectNodeContents(heading);
				getSelection().removeAllRanges();
				getSelection().addRange(range);
			});
			await page
				.locator('footer')
				.getByText(/^[\d.,]+ words selected$/u)
				.waitFor();
			await page.evaluate(() => getSelection().removeAllRanges());
		},
	);

	await check('a file of the tree says more than its path', async () => {
		const row = item('routes.ts');

		await row.waitFor();
		expect(
			(await row.getAttribute('title')) === null,
			'the row still has the path as its tooltip',
		);
		await row.getByText('routes.ts', { exact: true }).hover();

		const card = page.locator('[data-file-card]');

		await card.waitFor();

		const said = await card.innerText();

		for (const fact of ['routes.ts', 'Git', 'Modified', 'Changed', 'Size'])
			expect(
				said.includes(fact),
				`the card does not say ${fact}: ${said}`,
			);
		expect(/\d\s(?:B|KB|MB)\b/u.test(said), `no size in: ${said}`);
		expect(/ago|\d{4}/u.test(said), `no date in: ${said}`);
		await shot('13-file-card');
		// away from it, it goes
		await page.mouse.move(900, 600);
		await card.waitFor({ state: 'detached' });
	});

	await check('the layout is reset from the settings', async () => {
		await page
			.getByRole('button', { exact: true, name: 'Settings' })
			.click();

		const dialog = page.getByRole('dialog', { name: 'Settings' });

		await goToSetting(dialog, 'panels/bars');
		await dialog
			.getByRole('radiogroup', { name: 'Files' })
			.getByRole('radio', { name: 'Right' })
			.click();
		await applySettings(page);
		await bar('right')
			.getByRole('button', { exact: true, name: 'Files' })
			.waitFor({ state: 'attached' });
		await shot('12-settings-layout');
		await dialog.getByRole('button', { name: 'Reset layout' }).click();
		await applySettings(page);
		await page.waitForFunction(
			() =>
				document
					.querySelector('aside[data-side="left"] section[data-view]')
					?.getAttribute('data-view') === 'files',
		);
		await page.keyboard.press('Escape');
	});

	await check('nothing overflows the window', async () => {
		const overflow = await page.evaluate(
			() =>
				document.documentElement.scrollWidth -
				document.documentElement.clientWidth,
		);

		expect(
			overflow <= 0,
			`the page is ${overflow}px wider than the window`,
		);
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
