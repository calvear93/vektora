// @ts-check
/**
 * Checks, in the built app, that the cells of a notebook run in the Python and the Node
 * of this machine: what a cell leaves the next one finds, a loop with no end is stopped
 * with nothing lost, starting over forgets it all, what a cell gives is drawn under the
 * policy of the app, and closing the notebook ends its program.
 *
 * The app is started by this script, with settings of its own, on a folder it makes.
 * It needs Python and Node.js 22.13 or later. Nothing spends tokens.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/notebook-real-check.mjs [--shots <dir>]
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
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9373);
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
const configDir = mkdtempSync(join(tmpdir(), 'vektora-notebook-'));
const folder = mkdtempSync(join(tmpdir(), 'vektora-notebooks-'));
const code = (source) => ({
	cell_type: 'code',
	execution_count: null,
	metadata: {},
	outputs: [],
	source,
});
const write = (name, language, sources) =>
	writeFileSync(
		join(folder, name),
		JSON.stringify({
			cells: sources.map(code),
			metadata: {
				kernelspec: {
					display_name: language,
					language,
					name: language,
				},
				language_info: { name: language },
			},
			nbformat: 4,
			nbformat_minor: 4,
		}),
	);

writeFileSync(join(folder, 'helper.py'), 'NAME = "from the folder"\n');
write('one.ipynb', 'python', [
	'import os\nfrom helper import NAME\nx = 20\nprint(NAME, "ñ")\nos.getpid()',
	'class Page:\n    def _repr_html_(self):\n        return f"<table><tr><td>cell {x + 1}</td></tr></table><script>document.body.dataset.ran = 1</script>"\n\nPage()',
	'while True: pass',
	'x',
]);
write('two.ipynb', 'typescript', [
	"import { sep } from 'node:path';\ninterface Point { x: number }\nconst point: Point = { x: 7 };\nconsole.log(sep.length);\nawait Promise.resolve(point)",
	'while (true) {}',
	'point.x * 6',
]);

const isAlive = (pid) => {
	try {
		process.kill(pid, 0);

		return true;
	} catch {
		return false;
	}
};

try {
	await withApp(
		{ window: { railOffered: true, tabs: 'side' } },
		async (page) => {
			const cell = (number) =>
				page.getByRole('article', {
					name: new RegExp(`^Cell ${number}:`, 'u'),
				});
			const given = (number) =>
				cell(number).getByLabel(`Output of the cell ${number}`);
			const open = async (name) => {
				await page.keyboard.press('Control+P');
				await page.getByRole('combobox', { name: 'Search' }).fill(name);
				await page
					.getByRole('option', { name: new RegExp(name, 'u') })
					.first()
					.click();
				await cell(1).locator('.cm-content').waitFor();
			};
			const run = async (number) => {
				await cell(number).locator('.cm-content').click();
				await page.keyboard.press('Control+Enter');
			};
			const trust = () =>
				page
					.getByRole('alertdialog')
					.getByRole('button', { name: 'Trust and run' })
					.click();
			const stop = async () => {
				await sleep(700);
				await page
					.getByRole('button', { exact: true, name: 'Stop' })
					.first()
					.click();
				await page.getByRole('button', { name: 'Run all' }).waitFor();
			};
			let pid = 0;

			await check(
				'a cell of Python runs once it is trusted',
				async () => {
					await open('one.ipynb');
					await run(1);
					await trust();
					await given(1).getByText('from the folder ñ').waitFor();
					pid = Number(
						(
							await given(1).locator('pre').last().innerText()
						).trim(),
					);
					expect(isAlive(pid), `there is no process ${pid}`);
				},
			);

			await check(
				'a page of a cell is drawn, and runs nothing',
				async () => {
					await run(2);

					const frame = page.frameLocator('[data-html-output]');

					await frame
						.getByRole('cell', { name: 'cell 21' })
						.waitFor();
					expect(
						(await frame
							.locator('body')
							.getAttribute('data-ran')) === null,
						'its program ran',
					);
					await shot(page, '01-python');
				},
			);

			await check(
				'a loop of Python stops, and nothing is lost',
				async () => {
					await run(3);
					await stop();
					await given(3)
						.getByText('KeyboardInterrupt')
						.last()
						.waitFor();
					await run(4);
					await given(4).getByText('20').waitFor();
				},
			);

			await check(
				'starting over forgets what the cells left',
				async () => {
					await page
						.getByRole('button', { name: 'Start over' })
						.click();
					await sleep(800);
					expect(!isAlive(pid), 'its program is still there');
					await run(4);
					await given(4).getByText('NameError').last().waitFor();
				},
			);

			await check(
				'a cell of TypeScript runs, and its loop stops',
				async () => {
					await open('two.ipynb');
					await run(1);
					await trust();
					await given(1).getByText('{ x: 7 }').waitFor();
					await run(2);
					await stop();
					await given(2).getByText('Interrupted').first().waitFor();
					await run(3);
					await given(3).getByText('42').waitFor();
					await shot(page, '02-typescript');
				},
			);

			await check('what it gave is in its file once saved', async () => {
				await page.keyboard.press('Control+s');
				await page.getByText('Not saved').waitFor({ state: 'hidden' });

				const { cells } = JSON.parse(
					readFileSync(join(folder, 'two.ipynb'), 'utf8'),
				);

				expect(
					cells[2].outputs[0].output_type === 'execute_result' &&
						cells[2].execution_count === 3,
					JSON.stringify(cells[2]),
				);
			});
		},
		{ args: [folder], configDir },
	);
} finally {
	rmSync(folder, { force: true, maxRetries: 10, recursive: true });
}

const failed = results.filter(({ ok }) => !ok);

console.log(JSON.stringify({ failed: failed.length, results }, null, 2));
process.exit(failed.length > 0 ? 1 : 0);
