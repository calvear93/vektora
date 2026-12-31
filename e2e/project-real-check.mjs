// @ts-check
/**
 * Checks, in the built app, what a project brings: a diagram laid out by ELK under the
 * rules of the app for its page, a task of its `.vscode/tasks.json` that says what it
 * runs and then runs, the tabs gone through with the keys held, and the panel of an
 * agent that cannot be shown. The agent is opened and asked nothing.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/project-real-check.mjs [--shots <dir>]
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { showAgents } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9378);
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
const withApp = async (seed, run, { args = [], configDir }) => {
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

const folder = mkdtempSync(join(tmpdir(), 'vektora-project-'));
const configDir = mkdtempSync(join(tmpdir(), 'vektora-project-config-'));

mkdirSync(join(folder, '.vscode'));
writeFileSync(
	join(folder, '.vscode', 'tasks.json'),
	`{
	// as an editor writes it
	"version": "2.0.0",
	"tasks": [
		{ "label": "greet", "type": "shell", "command": "echo", "args": ["from the task"] },
	],
}`,
);
writeFileSync(
	join(folder, 'flow.mmd'),
	'---\nconfig:\n  layout: elk\n---\nflowchart LR\n  A[Start] --> B{Is it?} --> C[End]\n  B --> A\n',
);

const openFile = async (page, name) => {
	await page.keyboard.press('Control+P');
	await page.getByRole('combobox', { name: 'Search' }).fill(name);
	await page.getByRole('option', { name }).first().waitFor();
	await page.keyboard.press('Enter');
	await page
		.locator('[data-tab-id][data-active]', { hasText: name })
		.waitFor();
};

await withApp(
	{
		harnessRoots: [
			{ path: resolve('fixtures/harnesses'), pattern: 'AI.Harness.*' },
		],
		window: { railOffered: true },
	},
	async (page) => {
		const problems = [];

		page.on('console', (entry) => {
			if (entry.type() === 'error') problems.push(entry.text());
		});
		await sleep(3000);

		await check('a diagram is laid out by ELK', async () => {
			let engine = false;

			// the one large piece that says the name of its ways to lay out
			page.on('response', async (answer) => {
				if (/\.js$/u.test(answer.url()))
					engine ||= (await answer.text().catch(() => '')).includes(
						'elk.layered',
					);
			});
			await openFile(page, 'flow.mmd');

			const drawing = page
				.locator('svg[aria-roledescription^="flowchart"]')
				.first();

			await drawing.waitFor();
			await drawing.getByText('Is it?').first().waitFor();
			await shot(page, 'elk');
			expect(problems.length === 0, problems.join(' / '));

			await sleep(300);
			expect(engine, 'ELK was not read');
		});

		await check(
			'a task of the project says what it runs, and runs',
			async () => {
				await page
					.getByRole('button', { name: 'Search or run a command' })
					.click();
				await page
					.getByRole('combobox', { name: 'Search' })
					.fill('greet');
				await page
					.getByRole('option', { name: 'Task: greet' })
					.first()
					.click();

				const asked = page.getByRole('alertdialog');

				await asked.getByText('from the task').first().waitFor();
				await shot(page, 'task');
				await asked
					.getByRole('button', { exact: true, name: 'Run' })
					.click();
				await page.waitForFunction(() =>
					Object.values(globalThis.__vektoraTerminals()).some(
						(text) => /^from the task/mu.test(text),
					),
				);
				await shot(page, 'task-ran');
			},
		);

		await check(
			'the tabs are gone through with the keys held',
			async () => {
				for (let opened = 0; opened < 4; opened += 1) {
					await page.keyboard.press('Control+Shift+T');
					await sleep(700);
				}

				const tabs = await page.getByRole('tab').count();
				const watch = page.evaluate(async () => {
					const gaps = [];
					let last = performance.now();

					for (const from = last; last - from < 4000;) {
						await new Promise((done) => {
							requestAnimationFrame(done);
						});

						const now = performance.now();

						gaps.push(now - last);
						last = now;
					}

					gaps.sort((one, other) => other - one);

					return {
						frames: gaps.length,
						slowestMs: Math.round(gaps[0]),
					};
				});

				await page.keyboard.down('Control');
				for (let turn = 0; turn < 90; turn += 1) {
					await page.keyboard.down('Tab');
					await sleep(33);
				}
				await page.keyboard.up('Tab');
				await page.keyboard.up('Control');

				const seen = await watch;

				await shot(page, 'tabs');
				expect(tabs > 3, `there are ${tabs} tabs`);
				expect(seen.slowestMs < 150, JSON.stringify(seen));

				return { tabs, ...seen };
			},
		);

		await check('a panel that cannot be shown says so, whole', async () => {
			await showAgents(page);

			const panel = page.getByRole('complementary', {
				name: 'Right bar',
			});

			await panel
				.getByRole('button', { name: /^Start Demo/u })
				.first()
				.click();
			await page.getByRole('region', { name: 'Demo board' }).waitFor();

			const agents = join(configDir, 'data', 'agents');
			const own = readdirSync(agents).find((name) =>
				name.endsWith('.settings.json'),
			);

			writeFileSync(
				join(agents, own.replace('.settings.json', '.panel.json')),
				JSON.stringify({
					title: 'Elsewhere',
					url: 'https://example.com/',
				}),
			);

			const said = page.getByText('This panel cannot be shown');

			await said.waitFor();
			await shot(page, 'panel');

			const over = await said.evaluate((element) => {
				const section = element.closest('section');

				return section.scrollWidth - section.clientWidth;
			});

			expect(over <= 0, `it goes ${over} px out of its pane`);
		});

		await check(
			'closing its tab asks first, and ends the agent',
			async () => {
				const tab = page.getByRole('tab', { name: /Demo/u }).first();

				await tab.click({ button: 'right' });
				await page
					.getByRole('menuitem', { name: /^Close/u })
					.first()
					.click();
				await sleep(500);
				await shot(page, 'closing');
				await page
					.getByRole('alertdialog')
					.getByRole('button', { name: 'Close the tab' })
					.click();
				await tab.waitFor({ state: 'hidden' });
			},
		);
	},
	{ args: [folder], configDir },
);

rmSync(folder, {
	force: true,
	maxRetries: 10,
	recursive: true,
	retryDelay: 400,
});
console.log(JSON.stringify({ results }, null, 2));
if (results.some(({ ok }) => !ok)) process.exit(1);
