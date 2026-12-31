// @ts-check
/**
 * Checks, in the built app, the panel of a harness: that its page has what is beside it
 * and goes on using what a browser gives, and that it reaches no command of the app. The
 * page of the check does the same as one written by who wants more than a panel.
 *
 * The app is started by this script, with settings and a harness of its own, and a program
 * that stands for the AI tool: nothing spends tokens. Windows only.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/agent-panel-real-check.mjs [--shots <dir>]
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attacks } from './hostile.lib.mjs';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9398);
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

// a server on this machine: a panel may ask it, as it always could
const outside = createServer((_, response) => {
	response.setHeader('Access-Control-Allow-Origin', '*');
	response.end('a server of this machine');
});

await new Promise((done) =>
	outside.listen(0, '127.0.0.1', () => done(undefined)),
);

const { port: outsidePort } = /** @type {import('node:net').AddressInfo} */ (
	outside.address()
);
const away = `http://127.0.0.1:${outsidePort}`;
const root = mkdtempSync(join(tmpdir(), 'vektora-agent-panel-'));
const configDir = join(root, 'config');
const harness = join(root, 'watched');
const made = join(root, 'made.txt');
const secret = join(root, 'secret.txt');
const tool = join(root, 'fake-tool.mjs');
const command = join(root, 'fake-claude.cmd');

mkdirSync(configDir);
mkdirSync(join(harness, 'board'), { recursive: true });
writeFileSync(secret, 'outside the harness');
writeFileSync(join(harness, 'AGENTS.md'), '# Watched\n');
writeFileSync(
	join(harness, 'vektora.json'),
	JSON.stringify({
		name: 'Watched',
		panel: { file: 'board/index.html', title: 'Watched board' },
	}),
);
writeFileSync(
	join(harness, 'board', 'board.json'),
	'{"title":"from its data"}',
);
writeFileSync(
	join(harness, 'board', 'part.js'),
	'export const name = "a module";',
);
writeFileSync(
	join(harness, 'board', 'look.css'),
	'h1 { color: rgb(39, 147, 62); }',
);
writeFileSync(
	join(harness, 'board', 'index.html'),
	`<!doctype html><title>Board</title><link rel="stylesheet" href="look.css"><h1>Board</h1>
<p id="data"></p><p id="module"></p><p id="kept"></p><p id="near"></p>
<script>
const put = (id, text) => { document.querySelector(id).textContent = text; };
fetch('board.json').then((answer) => answer.json()).then(({ title }) => put('#data', title), () => put('#data', 'no data'));
fetch('${away}/x').then((answer) => answer.text()).then((text) => put('#near', text), () => put('#near', 'no server'));
try { localStorage.setItem('a', 'it keeps'); put('#kept', localStorage.getItem('a')); } catch { put('#kept', 'it keeps nothing'); }
</script>
<script type="module">import { name } from './part.js'; document.querySelector('#module').textContent = name;</script>
<script>${attacks({ away, made, secret })}</script>`,
);
writeFileSync(
	tool,
	`if (process.argv.includes('--version')) { console.log('0.0.0 (made up)'); process.exit(0); }
console.log('made-up agent: ready');
process.stdin.resume();
`,
);
writeFileSync(command, `@"${process.execPath}" "${tool}" %*\r\n`);
writeFileSync(
	join(configDir, 'config.json'),
	JSON.stringify({
		agents: { alerts: { flash: false, notify: false, sound: false } },
		harnessRoots: [{ path: root, pattern: 'watched' }],
		providers: [{ command, id: 'claude' }],
		window: { railOffered: true, tabs: 'side' },
	}),
);

const app = spawn(exe, [], {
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
			browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
		} catch (error) {
			if (tries > 40) throw error;

			await sleep(500);
		}

	const page = browser
		.contexts()
		.flatMap((context) => context.pages())
		.find((candidate) => !candidate.url().startsWith('devtools://'));
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const panel = page.frameLocator('iframe[title="Watched board"]');

	page.setDefaultTimeout(20_000);
	await startTerminal(page);

	await check(
		'its page has what is beside it, and a server near',
		async () => {
			await page
				.getByRole('button', { name: 'Search or run a command' })
				.click();
			await page.getByRole('combobox', { name: 'Search' }).fill('Start ');
			await page
				.getByRole('option', { name: /^Start /u })
				.first()
				.waitFor();
			await page.keyboard.press('Enter');
			for (const text of [
				'from its data',
				'a module',
				'it keeps',
				'a server of this machine',
			])
				await panel.getByText(text, { exact: true }).waitFor();
			expect(
				(await panel
					.locator('h1')
					.evaluate((node) => getComputedStyle(node).color)) ===
					'rgb(39, 147, 62)',
				'its styles are missing',
			);
			await shot('1-panel');
		},
	);
	await check('it reaches no command of the app', async () => {
		await panel.locator('body[data-said]').waitFor({ timeout: 60_000 });

		const { hasKey, ...said } = JSON.parse(
			await panel.locator('body').getAttribute('data-said'),
		);
		const got = Object.entries(said).filter(
			([, answer]) => answer !== 'refused',
		);

		await sleep(500);
		expect(got.length === 0, JSON.stringify({ got, hasKey }));
		expect(!existsSync(made), 'a command of the app was run');

		return { hasKey, tried: Object.keys(said).length };
	});
} finally {
	await browser?.close().catch(() => undefined);
	outside.close();
	try {
		execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], {
			stdio: 'ignore',
		});
	} catch {
		// it had ended already
	}
	await sleep(1500);
	rmSync(root, {
		force: true,
		maxRetries: 10,
		recursive: true,
		retryDelay: 400,
	});
}

const failed = results.filter(({ ok }) => !ok).length;

console.log(JSON.stringify({ failed, results }, null, 2));
process.exit(failed > 0 ? 1 : 0);
