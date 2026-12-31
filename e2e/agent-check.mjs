// @ts-check
/**
 * Checks an agent in the real app, with the real tool: starts Claude Code from the
 * demo harness of this repository and waits for it to say what it is doing. It uses
 * the login of whoever runs it, and a few tokens: it is run by hand, not with the
 * other checks.
 *
 * The app must be started with a debugging port and with `fixtures/harnesses` as a
 * harness folder (pattern `AI.Harness.*`):
 *
 * The settings of the app say the model and the effort it is asked with
 * (`interactiveArgs` of the provider). A mode that plans may take a better model than the
 * one that is said: `--permission-mode default` keeps the cheap one.
 *
 *   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 bun tauri dev
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/agent-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CONFIG_DIR, the settings folder the app was started with.
 */
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { leaveSettings, showAgents, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const endpoint = process.env.VEKTORA_CDP ?? 'http://127.0.0.1:9333';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];

const check = async (name, run) => {
	try {
		results.push({ name, ok: true, ...(await run()) });
	} catch (error) {
		results.push({ error: String(error).split('\n')[0], name, ok: false });
	}
};

const browser = await chromium.connectOverCDP(endpoint);

try {
	const page = browser
		.contexts()
		.flatMap((context) => context.pages())
		.find((candidate) => !candidate.url().startsWith('devtools://'));

	await startTerminal(page);

	if (!page) throw new Error('the app has no page');

	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};

	page.on('console', (message) => {
		if (message.type() === 'error')
			problems.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	const panel = page.getByRole('complementary', { name: 'Right bar' });
	const running = panel.getByRole('region', { name: 'Running' });
	/** Opens all there is of the harnesses, and gives the commands of the one there. */
	const openBoard = async () => {
		await panel.getByRole('button', { name: /^See all/u }).click();

		return page.getByRole('list', { name: 'Commands of Demo' });
	};
	const screen = () =>
		page.evaluate(() =>
			Object.values(globalThis.__vektoraTerminals()).join('\n'),
		);

	await check(
		'the harness of the repository is found, with its commands',
		async () => {
			await showAgents(page);
			await panel
				.getByText('Demo', { exact: true })
				.first()
				.waitFor({ timeout: 20_000 });

			const commands = await openBoard();

			await commands.getByRole('button', { name: '/hello' }).waitFor();
			await commands.getByRole('button', { name: '/echo' }).waitFor();
			await shot('agent-01-catalogue');
			await page.keyboard.press('Escape');
			await commands.waitFor({ state: 'hidden' });

			return {};
		},
	);

	await check('the tool is found on this machine', async () => {
		await panel.getByRole('button', { name: 'Agent settings' }).click();

		const settings = page.getByRole('dialog', { name: 'Settings' });
		const claude = settings.getByText(/Claude Code/u).first();

		await claude.waitFor({ timeout: 20_000 });

		const version = await claude.innerText();

		await shot('agent-02-settings');
		await leaveSettings(page);

		return { version };
	});

	await check(
		'an agent runs the real tool and says what it is doing',
		async () => {
			const commands = await openBoard();

			await commands.getByRole('button', { name: '/hello' }).click();
			await running.getByRole('button', { name: /Demo/u }).waitFor();

			const seen = [];
			const started = Date.now();
			let text = '';

			while (Date.now() - started < 120_000) {
				text = await screen();

				const status = await running
					.getByRole('button', { name: /Demo/u })
					.innerText();
				const now = status.split('\n').at(-1);

				if (seen.at(-1) !== now) seen.push(now);
				// it is ready before it is asked, too: only the one after the work counts.
				// a folder the tool has not seen asks to be trusted. That is for the person
				// to answer, not for a check: it stops here, with the tool running
				if (
					/trust this/iu.test(text) ||
					(now === 'Ready' && text.includes('demo harness ready'))
				)
					break;

				await page.waitForTimeout(400);
			}

			await shot('agent-03-agent');

			if (/trust this/iu.test(text))
				return {
					seen,
					stoppedAt: 'the tool asks whether to trust the folder',
				};
			if (seen.at(-1) !== 'Ready')
				throw new Error(`never ready: ${seen}`);
			if (!text.includes('demo harness ready'))
				throw new Error('the tool did not answer the command');

			return { seen };
		},
	);

	await check(
		'the panel of the harness is shown, with what is beside its page',
		async () => {
			const board = page.getByRole('region', { name: 'Demo board' });
			const frame = board.frameLocator('iframe');

			await frame.getByRole('heading', { name: 'Demo board' }).waitFor();
			// its style sheet, its script and its data are served from the harness
			await frame.getByText('Read the harness (done)').waitFor();
			await shot('agent-04-panel');

			return {};
		},
	);

	await check(
		'an agent names its own panel, on this machine only',
		async () => {
			const dir = join(
				process.env.VEKTORA_CONFIG_DIR ?? '',
				'data',
				'agents',
			);
			const settings = readdirSync(dir).find((file) =>
				file.endsWith('.settings.json'),
			);

			if (!settings) throw new Error(`no agent in ${dir}`);

			// what the agent, or a tool of its harness, would write
			const panelFile = join(
				dir,
				settings.replace('.settings.json', '.panel.json'),
			);
			const server = createServer((_request, response) => {
				response.setHeader('Content-Type', 'text/html');
				response.end('<h1>Live monitor</h1>');
			});

			await new Promise((resolve) =>
				server.listen(0, '127.0.0.1', resolve),
			);

			try {
				const url = `http://127.0.0.1:${server.address().port}/`;

				writeFileSync(
					panelFile,
					JSON.stringify({ title: 'Monitor', url }),
				);

				const monitor = page.getByRole('region', { name: 'Monitor' });

				await monitor
					.frameLocator('iframe')
					.getByRole('heading', { name: 'Live monitor' })
					.waitFor();
				await monitor
					.getByRole('button', { name: 'Open in the browser' })
					.waitFor();
				await shot('agent-05-live-panel');

				writeFileSync(
					panelFile,
					JSON.stringify({
						title: 'Elsewhere',
						url: 'https://example.com/',
					}),
				);
				await page.getByText('This panel cannot be shown').waitFor();

				const reason = await page
					.getByText(/must be on this machine/u)
					.innerText();

				await shot('agent-06-refused-panel');

				return { reason: reason.split('\n').at(-1) };
			} finally {
				server.close();
			}
		},
	);

	await check('closing its tab ends the agent', async () => {
		await page
			.getByRole('tab', { name: /Demo/u })
			.first()
			.click({ button: 'right' });
		await page
			.getByRole('menuitem', { name: /^Close/u })
			.first()
			.click();
		// it is running: it asks first
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: 'Close the tab' })
			.click();
		await running
			.getByRole('button', { name: /Demo/u })
			.waitFor({ state: 'hidden' });

		return {};
	});
} finally {
	await browser.close();
}

console.log(
	JSON.stringify({
		failed: results.filter((result) => !result.ok).length,
		problems,
		results,
	}),
);
