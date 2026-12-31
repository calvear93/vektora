/**
 * Checks the viewers of the real app, over CDP: a change of a real repository side by
 * side, the graph of its branches, and a DBML, an HTML and a PDF file of it.
 *
 * The app is started first, with its web view listening:
 *
 *   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 \
 *   VEKTORA_CONFIG_DIR=<a folder for this check> vektora.exe
 *
 *   VEKTORA_REPO=<a repository made for it: see below> node e2e/viewers-check.mjs
 *
 * The repository has a `greet.js`, a commit `chore: start` with one before it, and a last
 * one that changes that file, `feat: add shout helper`. The settings of the app put the
 * tabs at the side: `{ "window": { "railOffered": true, "tabs": "side" } }`.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { showFiles, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const endpoint = process.env.VEKTORA_CDP ?? 'http://127.0.0.1:9333';
const repo = process.env.VEKTORA_REPO;

// it is written in: never the repository these checks are of
if (repo && import.meta.dirname.startsWith(resolve(repo)))
	throw new Error(
		'VEKTORA_REPO is written in: give a repository made for it',
	);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];
const MARK = `viewers${Date.now()}`;

if (!repo)
	throw new Error('VEKTORA_REPO is the repository the check writes in');
if (shots) mkdirSync(shots, { recursive: true });

/** A PDF of one page that says one thing. */
const pdf = (words) => {
	const stream = `BT /F1 24 Tf 72 700 Td (${words}) Tj ET`;
	const objects = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
		`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
	];
	let text = '%PDF-1.4\n';
	const offsets = objects.map((object, index) => {
		const offset = text.length;

		text += `${index + 1} 0 obj\n${object}\nendobj\n`;

		return offset;
	});
	const start = text.length;

	text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	text += offsets
		.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
		.join('');
	text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;

	return text;
};

// what the viewers are given to show
mkdirSync(join(repo, 'docs'), { recursive: true });
writeFileSync(
	join(repo, 'docs', 'schema.dbml'),
	'Table users {\n  id int [pk]\n  name varchar\n}\n\nTable visits {\n  id int [pk]\n  user_id int [ref: > users.id]\n}\n',
);
writeFileSync(
	join(repo, 'docs', 'page.html'),
	`<h1>Page ${MARK}</h1><img src="https://example.invalid/a.png"><script>document.title = 'ran';</script>`,
);
writeFileSync(join(repo, 'docs', 'paper.pdf'), pdf('A paper'), 'latin1');
appendFileSync(join(repo, 'greet.js'), `\n// ${MARK}\n`);
execFileSync('git', ['-C', repo, 'branch', '-f', 'check/side', 'HEAD~1']);

const results = [];
const problems = [];

const check = async (name, run) => {
	try {
		results.push({ name, ok: true, ...(await run()) });
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 3).join(' '),
			name,
			ok: false,
		});
	}
};

const browser = await chromium.connectOverCDP(endpoint);

try {
	const page = browser
		.contexts()
		.flatMap((context) => context.pages())
		.find((candidate) => !candidate.url().startsWith('devtools://'));

	await startTerminal(page);
	await showFiles(page);
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const tree = () => page.getByRole('tree');
	const item = (name) => tree().getByRole('treeitem', { exact: true, name });
	const requests = [];

	page.setDefaultTimeout(15_000);
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
	page.on('requestfinished', (request) => requests.push(request.url()));
	page.on('requestfailed', (request) => {
		// one its policy stops is told too, and never leaves
		if (request.failure()?.errorText !== 'csp')
			requests.push(request.url());
	});

	await check(
		'the app shows its own page, and is in the repository',
		async () => {
			await page.getByRole('tab').first().waitFor();
			await page.locator('[data-pane]').first().click();
			await page.waitForFunction(
				() =>
					Object.values(globalThis.__vektoraTerminals?.() ?? {}).some(
						Boolean,
					),
				null,
				{ timeout: 30_000 },
			);
			await page.keyboard.type(`cd "${repo}"`);
			await page.keyboard.press('Enter');

			if (
				(await page
					.locator('aside[data-side="left"][data-open]')
					.count()) === 0
			)
				await page.keyboard.press('Control+Shift+E');

			await item('greet.js').waitFor({ timeout: 30_000 });

			return { url: page.url() };
		},
	);

	await check('a change of a real file is shown side by side', async () => {
		await item('greet.js').click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Show changes' }).click();

		const dialog = page.getByRole('group', { name: /Changes of/u });
		const viewer = dialog.locator('[data-diff-viewer="split"]');

		await viewer
			.locator('.cm-editor')
			.nth(1)
			.getByText(`// ${MARK}`)
			.waitFor();

		if (
			(await viewer
				.locator('.cm-editor')
				.first()
				.getByText(`// ${MARK}`)
				.count()) > 0
		)
			throw new Error('what was added is on the side of before too');

		await shot('view-01-diff');
		await page
			.getByRole('tab', { name: /^Diff/u })
			.click({ button: 'middle' });
		await dialog.waitFor({ state: 'detached' });
	});

	await check(
		'the branches and the graph of the real commits are shown',
		async () => {
			const git = page.getByRole('region', { name: 'Git' });

			if ((await git.count()) === 0 || !(await git.isVisible()))
				await page.keyboard.press('Control+Shift+G');

			await git
				.getByRole('button', { name: 'History and branches' })
				.click();

			// with little room the branches give way to the graph: the bar Git is in
			// closes, and the tabs are left as icons
			await page.keyboard.press('Control+Shift+G');
			await page.keyboard.press('Control+Shift+B');

			const graph = page.getByRole('list', { name: 'Commits' });

			await graph
				.getByRole('button', { name: /chore: start/u })
				.waitFor();
			await page
				.getByRole('navigation', { name: 'Branches' })
				.getByRole('button', { exact: true, name: 'check/side' })
				.waitFor();
			await shot('view-02-branches');

			const commits = await graph.locator(':scope > li').count();

			// a commit gives its files, and a file what the commit did to it
			await graph
				.getByRole('button', { name: /add shout helper/u })
				.click();
			await page
				.getByRole('list', { name: /Files of/u })
				.getByRole('button', { name: /greet\.js/u })
				.click();

			const diff = page.getByRole('group', { name: /Changes of/u });

			await diff
				.getByText(/^Commit [0-9a-f]{7}$/u)
				.first()
				.waitFor();
			await diff
				.locator('[data-diff-viewer] .cm-content')
				.first()
				.waitFor();
			await shot('view-03-commit');
			await page
				.getByRole('tab', { name: /^Diff/u })
				.click({ button: 'middle' });
			await diff.waitFor({ state: 'detached' });
			await page.getByRole('tab').first().click();
			await page.keyboard.press('Control+Shift+B');
			await page.keyboard.press('Control+Shift+E');
			await item('docs').waitFor();

			return { commits };
		},
	);

	await check('a DBML file is drawn as a diagram', async () => {
		await item('docs').click();
		await item('schema.dbml').dblclick();

		const diagram = page.getByLabel('Preview of schema.dbml');

		await diagram.getByText('visits').first().waitFor();

		if ((await diagram.locator('path[class*="curve"]').count()) !== 1)
			throw new Error('the relation is not drawn');

		await shot('view-04-dbml');
	});

	await check(
		'an HTML file is shown as its page, and reaches nothing',
		async () => {
			requests.length = 0;
			await item('page.html').dblclick();

			const frame = page.frameLocator('iframe[data-html-page]');

			await frame
				.getByRole('heading', { name: `Page ${MARK}` })
				.waitFor();
			await page.waitForTimeout(500);

			if (requests.some((url) => url.includes('example.invalid')))
				throw new Error('the page asked another machine for a picture');
			if ((await page.title()) === 'ran')
				throw new Error('the script of the page reached the app');

			await shot('view-05-html');
		},
	);

	await check('a PDF is drawn by the app, with its text', async () => {
		await item('paper.pdf').dblclick();

		const viewer = page.locator('[data-pdf-viewer]');

		// the library is a chunk of its own, and its worker another
		await viewer.locator('[data-page="1"] canvas').waitFor();
		await viewer.getByText('A paper').waitFor();
		await shot('view-06-pdf');

		const box = await viewer.boundingBox();

		if (!box || box.height < 200)
			throw new Error('the document has no room');
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
