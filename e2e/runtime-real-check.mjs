// @ts-check
/**
 * Checks, in the built app, that the status bar says the Node a terminal would run, and
 * the other one once its `PATH` changes: in PowerShell as a command ends, and in Command
 * Prompt a moment after its line is sent. The two are programs of this check, told apart
 * by a version no Node has, so nothing has to be installed. They write down where they
 * are run from and with what, which has to be neither the project nor `NODE_OPTIONS`.
 * One that never answers is ended, and the bar still says there is one.
 *
 * The app is started by this script, with settings and folders of its own. Nothing
 * spends tokens: no AI tool is run. Only for Windows, where a shell tells its changes.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/runtime-real-check.mjs [--shots <dir>]
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9349);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (!exe) throw new Error('VEKTORA_EXE says which app is checked');
if (process.platform !== 'win32')
	throw new Error('only a shell of Windows tells the PATH it changed');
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

// the whole path: a short one (`SOMEON~1`) is not what a shell says it is in
const root = realpathSync.native(
	mkdtempSync(join(tmpdir(), 'vektora-runtime-')),
);
const configDir = join(root, 'config');
const project = join(root, 'project');
const seen = join(root, 'seen.txt');
/** Puts a program called Node in a folder of its own. */
const fake = (name, lines) => {
	const folder = join(root, name);

	mkdirSync(folder);
	writeFileSync(
		join(folder, 'node.cmd'),
		['@echo off', ...lines, ''].join('\r\n'),
	);

	return folder;
};
const saw = `>>"${seen}" echo %CD%^|%NODE_OPTIONS%^|`;
const first = fake('first', [saw, 'echo v91.1.0']);
const second = fake('second', [saw, 'echo v92.2.0']);
const silent = fake('silent', [
	'%SystemRoot%\\System32\\ping -n 60 127.0.0.1 >nul',
	`>"${join(root, 'late.txt')}" echo late`,
]);

mkdirSync(configDir);
mkdirSync(project);
writeFileSync(join(project, '.nvmrc'), '91\n');
writeFileSync(
	join(configDir, 'config.json'),
	JSON.stringify({ window: { railOffered: true, tabs: 'side' } }),
);

const app = spawn(exe, [], {
	env: {
		...process.env,
		// the theme of the app is written in the folder of Claude: not in the one of the person
		CLAUDE_CONFIG_DIR: join(configDir, 'claude'),
		VEKTORA_CONFIG_DIR: configDir,
		NODE_OPTIONS: '--no-warnings',
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
	},
	stdio: 'ignore',
});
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
	const status = page.locator('[data-status-bar]');
	const runtime = status.locator('[data-status-runtime]');
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const shell = async (name) => {
		await page.getByRole('button', { name: 'Choose what to open' }).click();
		await page
			.getByRole('group', { name: 'Terminal' })
			.getByRole('menuitem', { exact: true, name })
			.click();
		// the bar shows icons alone: what they are is said to who cannot see
		await status
			.locator(`[data-status-shell][aria-label="Terminal: ${name}"]`)
			.waitFor();
		await sleep(2500);
	};
	const line = async (text) => {
		await page.keyboard.type(text);
		await page.keyboard.press('Enter');
	};
	/** Waits for the bar to say a Node; gives how long it took. */
	const says = async (text, within = 10_000) => {
		const from = Date.now();

		await status
			.locator(
				// alone, or with what the project asks for after it
				`[data-status-runtime]:is([aria-label="${text}"], [aria-label^="${text}. "])`,
			)
			.waitFor({ timeout: within })
			.catch(async () => {
				await shot('failed');
				throw new Error(
					`not ${text}: it says ${await runtime.getAttribute('aria-label')}`,
				);
			});

		return Date.now() - from;
	};

	page.setDefaultTimeout(40_000);
	await startTerminal(page);

	await check(
		'PowerShell: the other version as its PATH changes',
		async () => {
			await shell('PowerShell');
			// not `cd`: a profile with fnm has it ask to install what `.nvmrc` says
			await line(
				`Microsoft.PowerShell.Management\\Set-Location '${project}'`,
			);
			await line(`$env:PATH = '${first};' + $env:PATH`);

			const tookFirst = await says('Node 91.1');

			expect(
				(await runtime.getAttribute('data-usage')) === null,
				'it warns with the Node that is asked for',
			);
			await line(`$env:PATH = '${second};' + $env:PATH`);

			const tookSecond = await says('Node 92.2');

			expect(
				(await runtime.getAttribute('data-usage')) === 'warning',
				'it does not say that the project asks for another',
			);
			await runtime.click();

			const panel = page.getByRole('dialog', {
				name: 'What runs your code here',
			});

			await panel.getByText(join(second, 'node.cmd')).waitFor();
			await panel.getByText('.nvmrc').waitFor();
			await shot('powershell');
			await page.keyboard.press('Escape');

			return { tookFirst, tookSecond };
		},
	);

	await check('Command Prompt: the same', async () => {
		await shell('Command Prompt');
		await line(`set PATH=${first};%PATH%`);
		await says('Node 91.1');
		await line(`set PATH=${second};%PATH%`);
		await says('Node 92.2');
		await shot('command-prompt');
	});

	await check('a relative folder of the PATH is not looked in', async () => {
		await line(`cd /d ${second}`);
		await line(`set PATH=.;${first}`);
		await says('Node 91.1');
	});

	await check('one that does not answer is ended', async () => {
		await line(`set PATH=${silent}`);

		// the page goes on meanwhile: the bar keeps what it said
		await says('Node 91.1', 1000);
		await says('Node', 8000);
		await shot('silent');

		const left = execFileSync(
			'powershell.exe',
			[
				'-NoProfile',
				'-Command',
				`@(Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" | Where-Object { $_.CommandLine -like '*${silent}*' }).Count`,
			],
			{ encoding: 'utf8' },
		).trim();

		expect(left === '0', `${left} are still running`);
		expect(!existsSync(join(root, 'late.txt')), 'it went on');
	});

	await check('asked once each, away from the project', async () => {
		// a prompt of the person may run Node too: what a shell runs has the options it was
		// started with, and what the app asks is known by having none
		const lines = readFileSync(seen, 'utf8')
			.trim()
			.split(/\r?\n/u)
			.filter((one) => one.split('|')[1] === '');

		for (const one of lines) {
			const [folder] = one.split('|');

			expect(!folder.startsWith(root), `it was run in ${folder}`);
		}
		expect(lines.length === 2, `they were run ${lines.length} times`);

		return { from: lines[0].split('|')[0] };
	});
} catch (error) {
	results.push({ error: String(error), name: 'the app', ok: false });
} finally {
	await browser?.close().catch(() => undefined);

	// only the app this check started is ended, with what it started
	try {
		execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], {
			stdio: 'ignore',
		});
	} catch {
		// it had ended already
	}
	await sleep(1500);
	// the web view lets go of its files a moment after it ends
	rmSync(root, {
		force: true,
		maxRetries: 10,
		recursive: true,
		retryDelay: 400,
	});
}

console.log(JSON.stringify({ results }, null, 2));
if (results.some(({ ok }) => !ok)) process.exit(1);
