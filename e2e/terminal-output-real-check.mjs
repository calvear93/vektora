#!/usr/bin/env node
/**
 * Checks, in the real app and with a real shell, that what each command wrote is found by
 * the marks of its prompt: what is copied, how it ended, a line longer than the screen, a
 * window that changes size, running it again; and that the files it names open.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/terminal-output-real-check.mjs <powershell | pwsh | cmd | bash> [--shots <dir>]
 *
 * Env: VEKTORA_CDP_PORT (one for each shell).
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startTerminal } from './start.lib.mjs';

const { chromium } = await import(
	process.env.PLAYWRIGHT_CORE
		? pathToFileURL(join(process.env.PLAYWRIGHT_CORE, 'index.mjs')).href
		: 'playwright-core'
);
const SHELLS = {
	bash: {
		args: ['-l', '-i'],
		command: 'C:\\Program Files\\Git\\bin\\bash.exe',
	},
	cmd: { args: [], command: 'cmd.exe' },
	powershell: { args: ['-NoLogo'], command: 'powershell.exe' },
	pwsh: { args: ['-NoLogo'], command: 'pwsh.exe' },
};
const [name = 'pwsh'] = process.argv.slice(2);
const at = process.argv.indexOf('--shots');
const shots = at === -1 ? null : process.argv[at + 1];
const port = Number(
	process.env.VEKTORA_CDP_PORT ?? 9480 + Object.keys(SHELLS).indexOf(name),
);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const root = mkdtempSync(join(tmpdir(), `vektora-output-${name}-`));
const config = join(root, 'config');
const project = join(root, 'project');
const git = (...args) =>
	execFileSync(
		'git',
		[
			'-c',
			'user.name=x',
			'-c',
			'user.email=x@x',
			'-c',
			'commit.gpgsign=false',
			...args,
		],
		{ cwd: project, stdio: 'ignore' },
	);

if (shots) mkdirSync(shots, { recursive: true });
mkdirSync(config);
mkdirSync(join(project, 'web', 'src'), { recursive: true });
writeFileSync(join(project, 'web', 'src', 'a.ts'), 'one\ntwo\nthree\n');
// a program that writes what tools do, the same in every shell
writeFileSync(
	join(project, 'say.cjs'),
	`const [what] = process.argv.slice(2);
const said = {
	bad: () => { console.log('it broke'); process.exitCode = 3; },
	long: () => console.log('x'.repeat(400) + '\\nend of it'),
	paths: () => console.log('web/src/a.ts:2:1 - error\\nweb/src/gone.ts:1 - error\\n+++ b/web/src/a.ts'),
	table: () => console.log(' id | name\\n----+------\\n  1 | Ana\\n  2 | Eva\\n(2 rows)'),
};
said[what]();
`,
);
git('init', '-q', '-b', 'main');
git('add', '.');
git('commit', '-q', '-m', 'first');
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({
		shells: [{ ...SHELLS[name], cwd: project, id: 'checked', label: name }],
		terminal: { completion: { enabled: false }, defaultShell: 'checked' },
		window: { railOffered: true },
	}),
);

const env = { ...process.env };

for (const one of Object.keys(env))
	if (/^VEKTORA_|^CLAUDE/u.test(one)) delete env[one];

const app = spawn(process.env.VEKTORA_EXE ?? '', [], {
	env: {
		...env,
		CLAUDE_CONFIG_DIR: join(root, 'claude'),
		VEKTORA_CONFIG_DIR: config,
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-features=CalculateNativeWinOcclusion`,
	},
	stdio: 'ignore',
});
const results = [];
let browser;

try {
	for (let tries = 0; !browser; tries++)
		try {
			browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
		} catch (error) {
			if (tries > 60) throw error;
			await sleep(500);
		}

	const page = browser
		.contexts()
		.flatMap((context) => context.pages())
		.find((one) => !one.url().startsWith('devtools'));

	page.setDefaultTimeout(8000);
	await startTerminal(page);

	const corner = page.locator('[data-output-corner]');
	const screen = () =>
		page.evaluate(() => Object.values(globalThis.__vektoraTerminals())[0]);
	const until = async (what, isSo, most = 10_000) => {
		const from = Date.now();

		while (Date.now() - from < most) {
			if (await isSo()) return;
			await sleep(50);
		}
		throw new Error(`${what} | ${(await screen()).slice(-400)}`);
	};
	/** Waits until the screen has not changed for a moment. */
	const still = async () => {
		for (
			let last = '', since = Date.now();
			Date.now() - since < 700;
			await sleep(60)
		) {
			const now = await screen();

			if (now !== last) {
				last = now;
				since = Date.now();
			}
		}
	};
	const line = async (text) => {
		await page.keyboard.type(text, { delay: 8 });
		await sleep(150);
		await page.keyboard.press('Enter');
		await still();
	};
	/** Puts the pointer on a row, found by the text of its tail on the page. */
	const hover = async (text) => {
		const at = await page.evaluate((wanted) => {
			const row = [
				...document.querySelectorAll('.xterm-rows > div'),
			].findLast((one) =>
				one.textContent.replaceAll('\u00A0', ' ').includes(wanted),
			);
			const box = row?.getBoundingClientRect();

			return box && { x: box.left + 24, y: box.top + box.height / 2 };
		}, text);

		if (!at)
			throw new Error(`"${text}" is not in sight | ${await screen()}`);
		await page.mouse.move(at.x + 5, at.y);
		await page.mouse.move(at.x, at.y);
		await sleep(450);

		return at;
	};
	const copied = async () => {
		await corner.getByRole('button', { name: 'Copy the output' }).click();
		await sleep(200);

		return page.evaluate(() => globalThis.__copied);
	};
	const same = (found, wanted) => {
		if (found !== wanted)
			throw new Error(
				`${JSON.stringify(found)}, not ${JSON.stringify(wanted)}`,
			);
	};
	const check = async (what, run) => {
		try {
			await run();
			results.push({ name: what, ok: true });
		} catch (error) {
			results.push({
				error: String(error).slice(0, 700),
				name: what,
				ok: false,
			});
		}
		if (shots)
			await page.screenshot({
				path: join(shots, `${name}-${results.length}.png`),
			});
	};
	const TABLE = ' id | name\n----+------\n  1 | Ana\n  2 | Eva\n(2 rows)';

	// what is copied is taken here: the clipboard is of the person
	await page.evaluate(() => {
		navigator.clipboard.writeText = (text) => {
			globalThis.__copied = text;

			return Promise.resolve();
		};
	});
	await until('no prompt', async () => (await screen()).trim() !== '');
	await still();
	await line('node say.cjs table');
	await line('node say.cjs bad');

	await check('what it wrote is copied as it was', async () => {
		await hover('2 | Eva');
		same(await copied(), TABLE);
	});
	await check('how it ended is told, by a shell that knows', async () => {
		await hover('it broke');

		const said = await corner.textContent();

		if (/^3 ·/u.test(said.trim()) !== (name !== 'cmd'))
			throw new Error(said);
	});
	await check('it runs again', async () => {
		await hover('2 | Eva');
		await corner
			.getByRole('button', { name: 'Run the command again' })
			.click();
		await until(
			'it did not run',
			async () => (await screen()).split('2 | Eva').length === 3,
		);
		await still();
		await hover('2 | Eva');
		same(await copied(), TABLE);
	});
	await check('a line longer than the screen is one', async () => {
		await line('node say.cjs long');
		await hover('end of it');
		same(await copied(), `${'x'.repeat(400)}\nend of it`);
	});
	await check('it is found after the window changes size', async () => {
		await page.setViewportSize({ height: 700, width: 900 });
		await still();
		await hover('end of it');
		same(await copied(), `${'x'.repeat(400)}\nend of it`);
	});
	await check('a file it names opens at its line', async () => {
		// the Bash of Windows may lose the first key after its window changes size
		await page.keyboard.type(' ');
		await page.keyboard.press('Backspace');
		await line('node say.cjs paths');
		await hover('gone.ts:1');
		same(
			await page.locator('.xterm[title], [title*="gone.ts"]').count(),
			0,
		);

		const { x, y } = await hover('web/src/a.ts:2');

		await page.locator('[title*="to open it at line 2"]').waitFor();
		await page.keyboard.down('Control');
		await page.mouse.click(x, y);
		await page.keyboard.up('Control');
		await page.getByRole('tab', { name: /a\.ts/u }).waitFor();
	});
} finally {
	await browser?.close().catch(() => undefined);
	try {
		execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], {
			stdio: 'ignore',
		});
	} catch {
		// it was closed already
	}
	await sleep(800);
	rmSync(root, {
		force: true,
		maxRetries: 8,
		recursive: true,
		retryDelay: 400,
	});
}

const ok = results.length > 0 && results.every((one) => one.ok);

console.log(
	JSON.stringify(
		{
			name,
			ok,
			results: results.filter((one) => !one.ok),
			passed: results.filter((one) => one.ok).length,
		},
		null,
		1,
	),
);
process.exit(ok ? 0 : 1);
