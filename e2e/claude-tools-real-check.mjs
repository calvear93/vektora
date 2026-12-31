// @ts-check
/**
 * Checks, in the built app, the category of the servers and the rules of Claude: a
 * server is added, tested and removed by the Claude Code of this machine, and an agent
 * of a harness is given the rules and the servers that are only of Vektora.
 *
 * The app and Claude are started with settings of their own, made by this script: the
 * ones of the person are not read nor written. That Claude has no account, so nothing
 * spends tokens.
 *
 * Claude Code adds no server from inside one of its own sessions: started from there,
 * the parts that need one are told as not run, and the script ends with 2.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/claude-tools-real-check.mjs [--shots <dir>]
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { goToSetting, leaveSettings } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9374);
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
/** One that needs Claude to add a server: it refuses to, inside a session of its own. */
const checkWithClaude = async (name, run) => {
	if (process.env.CLAUDECODE)
		results.push({ name, ok: true, skipped: 'inside a session of Claude' });
	else await check(name, run);
};
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

/** Runs the app on settings of its own, and what is asked of its page. */
const withApp = async (seed, run, { configDir }) => {
	if (seed)
		writeFileSync(join(configDir, 'config.json'), JSON.stringify(seed));

	const app = spawn(exe, [], {
		env: {
			...process.env,
			CLAUDE_CONFIG_DIR: claudeDir,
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

		page.setDefaultTimeout(15_000);
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.waitFor();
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
const configDir = mkdtempSync(join(tmpdir(), 'vektora-tools-'));
const claudeDir = mkdtempSync(join(tmpdir(), 'vektora-claude-'));
const root = mkdtempSync(join(tmpdir(), 'vektora-harnesses-'));
const folder = join(root, 'AI.Harness.Tools');
const state = join(claudeDir, '.claude.json');
const readState = () => JSON.parse(readFileSync(state, 'utf8'));
const mark = join(root, 'started.txt');

/** A server that answers what it is first asked, and leaves a mark when it starts. */
const SERVER = `
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
appendFileSync(process.argv[2], process.env.API_TOKEN + '\\n');
createInterface({ input: process.stdin }).on('line', (line) => {
	const { id, method, params } = JSON.parse(line);
	if (id === undefined) return;
	const result = method === 'initialize'
		? { capabilities: { tools: {} }, protocolVersion: params.protocolVersion, serverInfo: { name: 'small', version: '1.0.0' } }
		: { tools: [] };
	console.log(JSON.stringify({ id, jsonrpc: '2.0', result }));
});
`;

mkdirSync(join(folder, '.claude'), { recursive: true });
writeFileSync(join(folder, 'CLAUDE.md'), '# Tools\n');
writeFileSync(join(folder, 'small server.mjs'), SERVER);
writeFileSync(
	join(folder, '.claude', 'settings.json'),
	JSON.stringify({ permissions: { allow: ['Bash(git *)'] } }, null, 2),
);
writeFileSync(
	state,
	JSON.stringify({
		hasCompletedOnboarding: true,
		projects: {
			[folder.replaceAll('\\', '/')]: { hasTrustDialogAccepted: true },
		},
	}),
);

/** The files of the settings of the app whose name ends like this. */
const filesOf = (end) =>
	readdirSync(configDir, { recursive: true })
		.map(String)
		.filter((name) => name.endsWith(end))
		.map((name) => join(configDir, name));

try {
	await withApp(
		{ harnessRoots: [{ path: root }] },
		async (page) => {
			const quick = async (text) => {
				await page
					.getByRole('button', { name: 'Search or run a command' })
					.click();
				await page.getByRole('combobox', { name: 'Search' }).fill(text);
				await page.keyboard.press('Enter');
			};
			const row = (text) =>
				page.getByRole('listitem').filter({ hasText: text });
			const settings = page.getByRole('dialog', { name: 'Settings' });
			const dialog = page.getByRole('dialog', { name: 'Add server' });

			await check(
				'the rules of the project are told with their file',
				async () => {
					await quick('Settings: Claude');
					await goToSetting(page, 'claude/access');

					const place = page.getByLabel('Where', { exact: true });

					await place
						.locator('option')
						.nth(1)
						.waitFor({ state: 'attached' });
					await place.selectOption({ index: 1 });
					await row('Bash(git *)').waitFor();
					await shot(page, '01-rules');
				},
			);

			await checkWithClaude(
				'Claude adds a server, and nothing starts it',
				async () => {
					await page
						.getByRole('button', { name: 'Add server' })
						.click();
					await dialog.getByLabel('Name').first().fill('small');
					await dialog.getByLabel('Command').fill('node');
					await dialog
						.getByLabel('Arguments')
						.fill(`${join(folder, 'small server.mjs')}\n${mark}`);
					await dialog
						.getByRole('button', { exact: true, name: 'Add' })
						.first()
						.click();
					await dialog
						.getByLabel('Name 1', { exact: true })
						.fill('API_TOKEN');
					await dialog
						.getByLabel('Value 1', { exact: true })
						.fill('a "b" & c');
					await shot(page, '02-form');
					await dialog.locator('button[type="submit"]').click();
					await dialog
						.waitFor({ state: 'detached' })
						.catch(async (error) => {
							await shot(page, '03-not-added');
							throw new Error(
								(
									await dialog
										.getByRole('alert')
										.allInnerTexts()
								).join() || String(error),
							);
						});
					await row('small').first().waitFor();

					const [held] = Object.values(readState().projects)
						.map(({ mcpServers }) => mcpServers?.small)
						.filter(Boolean);

					expect(
						held?.env.API_TOKEN === 'a "b" & c',
						'its value was changed',
					);
					expect(
						held.args.length === 2,
						'its arguments were changed',
					);
					expect(
						!(await settings.innerText()).includes('a "b"'),
						'its value is shown',
					);
					expect(!existsSync(mark), 'it was started');
				},
			);

			await checkWithClaude(
				'it is started when it is tested, and answers',
				async () => {
					await page
						.getByRole('button', { name: 'Test small' })
						.click();
					await row('small').first().locator('[data-ok]').waitFor();
					await shot(page, '03-tested');
					expect(
						(await row('small')
							.first()
							.locator('[data-ok="true"]')
							.count()) === 1,
						await row('small').first().innerText(),
					);
					expect(
						readFileSync(mark, 'utf8').startsWith('a "b" & c'),
						'it did not get its variable',
					);
				},
			);

			await checkWithClaude('Claude removes it', async () => {
				await page
					.getByRole('button', { name: 'More actions for small' })
					.click();
				await page.getByRole('menuitem', { name: 'Remove' }).click();
				await page
					.getByRole('alertdialog')
					.getByRole('button', { name: 'Remove' })
					.click();
				await page
					.getByRole('button', { name: 'Test small' })
					.waitFor({ state: 'detached' });
				expect(
					!JSON.stringify(readState()).includes('small server'),
					'it is still in the settings of Claude',
				);
			});

			await check(
				'an agent gets the rules and servers of Vektora',
				async () => {
					const before = readFileSync(state, 'utf8');

					await page
						.getByRole('button', { name: 'Add server' })
						.click();
					await dialog
						.getByRole('radio', { name: 'Paste JSON' })
						.check();
					await dialog.getByLabel('Server JSON').fill(
						JSON.stringify({
							mcpServers: {
								own: { args: ['-v'], command: 'node' },
							},
						}),
					);
					await dialog
						.getByLabel('Where it is kept')
						.selectOption('own');
					await dialog.locator('button[type="submit"]').click();
					await dialog.waitFor({ state: 'detached' });
					await page.getByLabel('Rule type').selectOption('deny');
					await page
						.getByLabel('Rule', { exact: true })
						.fill('WebFetch');
					await page.keyboard.press('Enter');
					await row('WebFetch').waitFor();
					await page.getByLabel('Starting mode').selectOption('plan');
					expect(
						!readFileSync(state, 'utf8').includes('"own"') &&
							readFileSync(state, 'utf8') === before,
						'the settings of Claude were changed',
					);
					await leaveSettings(page);
					await page
						.getByRole('button', { name: 'Start AI.Harness.Tools' })
						.first()
						.click();

					for (
						let tries = 0;
						filesOf('.servers.json').length === 0;
						tries += 1
					) {
						expect(tries < 60, 'the agent was given no servers');
						await sleep(250);
					}

					const [servers] = filesOf('.servers.json');
					const [given] = filesOf('.settings.json');
					const { permissions } = JSON.parse(
						readFileSync(given, 'utf8'),
					);

					expect(
						JSON.parse(readFileSync(servers, 'utf8')).mcpServers.own
							.command === 'node',
						'it is not the server that was added',
					);
					expect(
						// the mode goes as an argument: claude-link-real-check sees it
						permissions.deny[0] === 'WebFetch',
						JSON.stringify(permissions),
					);
					// long enough for Claude to complain of what it was given
					await sleep(5000);
					await shot(page, '04-agent');
				},
			);

			await check(
				'the project takes the rules once they were read',
				async () => {
					await quick('Settings: Claude');
					await goToSetting(page, 'claude/access');
					await page
						.getByRole('button', { name: 'Write to the project' })
						.click();

					const write = page.getByRole('dialog', {
						name: 'Write to the project',
					});

					await write.locator('button[type="submit"]').click();
					await write.waitFor({ state: 'detached' });

					const { permissions } = JSON.parse(
						readFileSync(
							join(folder, '.claude', 'settings.json'),
							'utf8',
						),
					);

					expect(
						permissions.allow[0] === 'Bash(git *)' &&
							permissions.deny[0] === 'WebFetch',
						JSON.stringify(permissions),
					);
					await shot(page, '05-written');
				},
			);
		},
		{ configDir },
	);
} finally {
	for (const dir of [claudeDir, root])
		rmSync(dir, {
			force: true,
			maxRetries: 10,
			recursive: true,
			retryDelay: 400,
		});
}

const failed = results.filter(({ ok }) => !ok).length;

console.log(JSON.stringify({ failed, results }, null, 2));
process.exitCode =
	failed > 0 ? 1 : results.some(({ skipped }) => skipped) ? 2 : 0;
