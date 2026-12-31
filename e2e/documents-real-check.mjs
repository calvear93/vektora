// @ts-check
/**
 * Checks, in the built app, what the preview in a browser cannot say of documents: that
 * the maths, the diagrams and the pictures of a page are drawn under the policy of the
 * app, that a document is formatted, and that the files are still under their tab when
 * the app starts again.
 *
 * The app is started twice by this script, with settings of its own, on a folder it
 * makes. Nothing spends tokens: no AI tool is run.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/documents-real-check.mjs [--shots <dir>]
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9372);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (!exe) throw new Error('VEKTORA_EXE says which app is checked');
if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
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
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

/** Runs the app on settings of its own, and what is asked of its page. */
const withApp = async (seed, run, { args = [], configDir, keeps = false }) => {
	if (seed)
		writeFileSync(join(configDir, 'config.json'), JSON.stringify(seed));

	const app = spawn(exe, args, {
		env: {
			...process.env,
			// the theme of the app is written in the folder of Claude: not in the one of the person
			CLAUDE_CONFIG_DIR: join(configDir, 'claude'),
			VEKTORA_CONFIG_DIR: configDir,
			WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
		},
		stdio: 'ignore',
	});
	let browser;

	try {
		for (let tries = 0; !browser; tries += 1)
			try {
				browser = await chromium.connectOverCDP(
					`http://127.0.0.1:${port}`,
				);
			} catch (error) {
				if (tries > 40) throw error;

				await sleep(500);
			}

		const page = browser
			.contexts()
			.flatMap((context) => context.pages())
			.find((candidate) => !candidate.url().startsWith('devtools://'));

		page.setDefaultTimeout(40_000);
		await page.getByRole('tab').first().waitFor();
		await run(page);
	} finally {
		await browser?.close().catch(() => undefined);
		if (process.platform === 'win32')
			try {
				execFileSync(
					'taskkill',
					['/pid', String(app.pid), '/t', '/f'],
					{
						stdio: 'ignore',
					},
				);
			} catch {
				// it had ended already
			}
		else app.kill();
		await sleep(1500);
		// the web view lets go of its files a moment after it ends
		if (keeps) return;

		rmSync(configDir, {
			force: true,
			maxRetries: 10,
			recursive: true,
			retryDelay: 400,
		});
	}
};

const shot = async (page, name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};

const folder = mkdtempSync(join(tmpdir(), 'vektora-docs-'));
const configDir = mkdtempSync(join(tmpdir(), 'vektora-docs-config-'));

writeFileSync(
	join(folder, 'page.md'),
	`# Page

Inline $x^2$ and a block:

$$
\\int_0^1 x^2 \\, dx = \\frac{1}{3}
$$

\`\`\`mermaid
graph LR
	A[Start] --> B[End]
\`\`\`

> [!NOTE]
> A note.
`,
);
writeFileSync(join(folder, 'data.json'), '{"b":1,"a":[1,2,{"c":null}]}');

const openFile = async (page, name) => {
	await page.keyboard.press('Control+P');
	await page.getByRole('combobox', { name: 'Search' }).fill(name);
	await page.getByRole('option', { name }).first().waitFor();
	await page.keyboard.press('Enter');
	await page
		.locator('[data-tab-id][data-active]', { hasText: name })
		.waitFor();
};
const nested = (page) =>
	page.locator('[data-tab-id][data-nested]').allTextContents();

await withApp(
	{},
	async (page) => {
		const problems = [];

		page.on('console', (entry) => {
			if (entry.type() === 'error') problems.push(entry.text());
		});
		await sleep(3000);

		await check('maths and diagrams are drawn', async () => {
			await openFile(page, 'page.md');
			await page.locator('.katex-html').first().waitFor();
			await page
				.locator('svg[id*="mermaid"], [data-diagram] svg')
				.first()
				.waitFor();
			await page.evaluate(() => document.fonts.ready);

			const fonts = await page.evaluate(() =>
				[...document.fonts]
					.filter(
						({ family, status }) =>
							family.includes('KaTeX') && status === 'loaded',
					)
					.map(({ family }) => family),
			);

			await shot(page, 'markdown');
			expect(fonts.length > 0, 'the fonts of the maths were not loaded');
			expect(problems.length === 0, problems.join(' / '));

			return { fonts: fonts.length };
		});

		await check('a document is formatted and saved', async () => {
			await openFile(page, 'data.json');
			await page.locator('.cm-content').last().waitFor();
			// one right after the other: what is saved is what was formatted
			await page.keyboard.press('Shift+Alt+F');
			await page.keyboard.press('Control+S');
			await sleep(1500);
			await shot(page, 'formatted');

			const text = readFileSync(join(folder, 'data.json'), 'utf8');

			expect(/^\{\r?\n\s+"b": 1,/u.test(text), `it is ${text}`);
		});

		await check('the files are under the tab of the folder', async () => {
			const files = await nested(page);

			expect(files.length === 2, `under it: ${files.join()}`);
		});
		// the session is kept a moment after it changes
		await sleep(2500);
	},
	{ args: [folder], configDir, keeps: true },
);

await withApp(
	undefined,
	async (page) => {
		await check('and still are when the app starts again', async () => {
			await sleep(2000);

			const files = await nested(page);

			await shot(page, 'again');
			expect(files.length === 2, `under it: ${files.join()}`);
		});
	},
	{ configDir },
);
rmSync(folder, {
	force: true,
	maxRetries: 10,
	recursive: true,
	retryDelay: 400,
});

console.log(JSON.stringify({ results }, null, 2));
if (results.some(({ ok }) => !ok)) process.exit(1);
