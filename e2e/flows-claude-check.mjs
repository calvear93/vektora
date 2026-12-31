// @ts-check
/**
 * Runs a flow of two steps with the real Claude Code, in the built app, which this
 * script starts itself with settings of its own. **It uses your login and spends
 * tokens**: run it by hand. It is kept small on purpose: the cheapest model, the
 * lowest effort, two short steps with no terminal in an empty folder, and three
 * minutes each at most.
 *
 * What it shows is what a made-up tool cannot: that the real tool takes the
 * arguments of a step, and that its agent may run the command of its verdict
 * unasked (with no terminal, a tool that is not allowed is refused) and nothing
 * else needs to be.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/flows-claude-check.mjs [--model haiku]
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9342);
const modelFlag = process.argv.indexOf('--model');
const model = modelFlag === -1 ? 'haiku' : process.argv[modelFlag + 1];
const WORD = 'vektora-flow-ok';

if (!exe) throw new Error('VEKTORA_EXE says which app is checked');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const configDir = mkdtempSync(join(tmpdir(), 'vektora-real-flow-'));
const folder = join(configDir, 'work');
const history = join(configDir, 'data', 'runs', 'history.json');
const step = (id, prompt) => ({
	id,
	kind: 'agent',
	name: id,
	prompt,
	runIn: 'headless',
	timeoutMinutes: 3,
});

mkdirSync(folder);
writeFileSync(
	join(configDir, 'config.json'),
	JSON.stringify({
		// it needs the account of the person, so it runs in their folder of Claude: no theme is
		// written there
		agents: { look: { followTheme: false } },
		flows: [
			{
				id: 'real',
				name: 'Real flow',
				effort: 'low',
				folder,
				model,
				stages: [
					{
						steps: [
							step(
								'first',
								`Do nothing but report that this step went well, with the summary ${WORD}.`,
							),
						],
					},
					{
						steps: [
							step(
								'second',
								'The step before delivered: {delivery}. Do nothing but report that this step went well, with a summary that repeats the word it delivered.',
							),
						],
					},
				],
			},
		],
	}),
);

const app = spawn(exe, [], {
	env: {
		...process.env,
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
		VEKTORA_CONFIG_DIR: configDir,
	},
	stdio: 'ignore',
});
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
let browser;

try {
	for (let tries = 0; !browser; tries += 1)
		try {
			browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
		} catch (error) {
			if (tries > 40) throw error;

			await sleep(500);
		}

	const page = browser
		.contexts()
		.flatMap((context) => context.pages())
		.find((candidate) => !candidate.url().startsWith('devtools://'));

	page.setDefaultTimeout(200_000);

	const flow = page.locator('[data-flow]');
	const node = (name) => flow.getByRole('article', { exact: true, name });
	/** How a step ended: done, or anything it stopped at instead. */
	const settled = async (name) => {
		await page.waitForFunction(
			(label) =>
				['asking', 'failed', 'ok', 'stopped'].includes(
					[...document.querySelectorAll('[data-flow-step]')]
						.find(
							(step) => step.getAttribute('aria-label') === label,
						)
						?.getAttribute('data-status') ?? '',
				),
			name,
		);

		return {
			said: (await node(name).innerText()).replaceAll('\n', ' | '),
			status: await node(name).getAttribute('data-status'),
		};
	};

	await check(
		'the real tool takes the arguments of a step and gives its verdict unasked',
		async () => {
			await page
				.getByRole('button', { exact: true, name: 'Flows' })
				.click();
			await page.locator('[data-flow-entry="real"]').click();
			await page
				.getByRole('dialog', { name: 'Flows' })
				.getByRole('button', { exact: true, name: 'Open and edit' })
				.click();
			await flow.waitFor();
			await flow
				.getByRole('button', { exact: true, name: 'Start' })
				.click();

			const first = await settled('first');

			if (first.status !== 'ok' || !first.said.includes(WORD))
				throw new Error(`the first step: ${JSON.stringify(first)}`);

			return first;
		},
	);

	await check(
		'the next step is handed what the one before delivered, and the flow ends',
		async () => {
			const second = await settled('second');

			if (second.status !== 'ok' || !second.said.includes(WORD))
				throw new Error(`the second step: ${JSON.stringify(second)}`);

			await flow.getByText('Done', { exact: true }).first().waitFor();

			const runs = JSON.parse(readFileSync(history, 'utf8')).map(
				({ status, taskName, trigger }) =>
					`${taskName}:${trigger}:${status}`,
			);

			return { ...second, runs };
		},
	);
} finally {
	await browser?.close().catch(() => undefined);

	// only the app this check started is ended, with what it started
	if (app.exitCode === null)
		try {
			if (process.platform === 'win32')
				execFileSync(
					'taskkill',
					['/pid', String(app.pid), '/t', '/f'],
					{ stdio: 'ignore' },
				);
			else app.kill();
		} catch {
			// it ended by itself meanwhile
		}
}

const failed = results.filter(({ ok }) => !ok).length;

console.log(JSON.stringify({ failed, results }, null, 2));
process.exit(failed ? 1 : 0);
