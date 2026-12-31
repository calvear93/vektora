#!/usr/bin/env node
/**
 * Checks, in the real app and with the real shell, that what is written at its prompt is
 * read as it is and gone on with: a line of git with the branches of a repository, a folder
 * with a space, a line longer than the screen, a window that changes size, what was run
 * before, and nothing at all while a program runs. It also times the list.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/completion-real-check.mjs <powershell | pwsh | cmd | bash> [--shots <dir>]
 *
 * Env: VEKTORA_CDP_PORT (one for each shell).
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
	bash: { args: ['-l', '-i'], command: 'C:\\Program Files\\Git\\bin\\bash.exe' },
	cmd: { args: [], command: 'cmd.exe' },
	powershell: { args: ['-NoLogo'], command: 'powershell.exe' },
	pwsh: { args: ['-NoLogo'], command: 'pwsh.exe' },
};
const [name = 'pwsh'] = process.argv.slice(2);
const at = process.argv.indexOf('--shots');
const shots = at === -1 ? null : process.argv[at + 1];
const port = Number(
	process.env.VEKTORA_CDP_PORT ?? 9460 + Object.keys(SHELLS).indexOf(name),
);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const root = mkdtempSync(join(tmpdir(), `vektora-complete-${name}-`));
const config = join(root, 'config');
const project = join(root, 'project');
const git = (...args) =>
	execFileSync(
		'git',
		['-c', 'user.name=x', '-c', 'user.email=x@x', '-c', 'commit.gpgsign=false', ...args],
		{ cwd: project, stdio: 'ignore' },
	);

if (shots) mkdirSync(shots, { recursive: true });
mkdirSync(config);
mkdirSync(join(project, 'two words', 'inner'), { recursive: true });
writeFileSync(
	join(project, 'package.json'),
	JSON.stringify({ scripts: { 'dev:web': 'vite', test: 'vitest' } }),
);
git('init', '-q', '-b', 'main');
git('add', '.');
git('commit', '-q', '-m', 'first');
git('branch', 'feature/users');
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({
		shells: [{ ...SHELLS[name], cwd: project, id: 'checked', label: name }],
		terminal: { completion: { enabled: true, ghost: true }, defaultShell: 'checked' },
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
const times = [];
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

	const list = page.locator('[data-completions] [role="listbox"]');
	const names = () =>
		list
			.getByRole('option')
			.evaluateAll((all) =>
				all.map((one) => {
					const name = one.querySelector('[class*="name"]').cloneNode(true);

					// what is said after it goes apart
					name.querySelector('[class*="sign"]')?.remove();

					return name.textContent.trim();
				}),
			);
	const screen = () =>
		page.evaluate(() =>
			Object.values(globalThis.__vektoraTerminals()).join('\n'),
		);
	const until = async (what, isSo, most = 8000) => {
		const from = Date.now();

		while (Date.now() - from < most) {
			if (await isSo()) return;
			await sleep(40);
		}
		throw new Error(`${what} | ${(await names()).slice(0, 6)}`);
	};
	const offers = (one) =>
		until(`${one} is not offered`, async () => (await names()).includes(one));
	const none = async (what) => {
		await sleep(500);
		if ((await names()).length > 0) throw new Error(`${what}: ${await names()}`);
	};
	/** Waits until the screen has not changed for a moment. */
	const still = async () => {
		for (let last = '', since = Date.now(); Date.now() - since < 600; await sleep(60)) {
			const now = await screen();

			if (now !== last) since = Date.now();
			last = now;
		}
	};
	// not by a click: the list may be there
	const focus = () =>
		page.locator('[data-active] .xterm-helper-textarea').first().focus();
	const type = (text) => page.keyboard.type(text, { delay: 30 });
	/**
	 * Git Bash asks where the cursor is once its window changed size, and sometimes loses
	 * the key that came first, whatever is suggested or not: here that one is of no use.
	 */
	const settle = async () => {
		if (name !== 'bash') return;
		await type(' ');
		await sleep(400);
		await page.keyboard.press('Control+E');
		await page.keyboard.press('Control+W');
		await type('sta');
		await sleep(200);
	};
	const line = async (text) => {
		// a prompt that is still being drawn would be cut short
		await still();
		await page.keyboard.press('Control+C');
		await still();
		await type(text);
	};
	const shot = async (what) => {
		if (shots)
			await page.screenshot({ path: join(shots, `${name}-${what}.png`) });
	};
	const check = async (what, run) => {
		try {
			await run();
			results.push({ name: what, ok: true });
		} catch (error) {
			await shot(`failed-${results.length}`);
			results.push({
				error: String(error).split('\n')[0],
				name: what,
				ok: false,
				screen: (await screen()).split('\n').slice(-6),
			});
		}
	};

	await until('there is no prompt', async () =>
		(await screen()).includes('project'), 25_000);
	await sleep(1500);
	await focus();

	await check('what is known of git is offered, and Tab writes it', async () => {
		await type('git sw');
		await offers('switch');
		await shot('list');
		await page.keyboard.press('Tab');
		await until('it was not written', async () =>
			// the shell may foretell something after it
			/git switch\b/u.test((await screen()).split('\n').at(-1)));
	});

	await check('and then the branches of the repository', async () => {
		await offers('feature/users');
		await type('fea');
		await sleep(200);
		await page.keyboard.press('Tab');
		await sleep(400);
		await page.keyboard.press('Enter');
		await until('it did not switch', () =>
			readFileSync(join(project, '.git/HEAD'), 'utf8').includes('feature/users'));
	});

	await check('the scripts of the project, in a line longer than the screen', async () => {
		await line(`echo ${'word '.repeat(45)}${name === 'powershell' ? ';' : '&&'} npm run de`);
		await offers('dev:web');
		await shot('long');
		await page.keyboard.press('Tab');
		await until('it was not written', async () =>
			(await screen()).replaceAll(/\s+/gu, ' ').trimEnd().endsWith('npm run dev:web'));
	});

	// xterm does not wrap again the line of the cursor: when the prompt itself no longer
	// fits, a piece of it is lost, and nothing is offered until the next one
	const fits = name === 'pwsh' || name === 'bash';

	await check('a line is still read once the window changes size', async () => {
		await line('git sta');
		await offers('status');
		await page.keyboard.press('Control+Shift+E');
		await sleep(900);
		await focus();
		await settle();
		await type('t');
		if (fits) await offers('status');
		else await none('it was offered with the prompt cut');
		await page.keyboard.press('Control+Shift+E');
		await sleep(900);
		await focus();
		await settle();
		await line('git sta');
		await offers('status');
	});

	await check('a folder with a space is written so that the shell goes in', async () => {
		await line('cd tw');
		await offers('two words');
		await page.keyboard.press('Tab');
		// what it has inside comes next: Enter leaves the list, and the next one runs
		await offers('inner');
		await page.keyboard.press('Enter');
		await none('Enter did not leave the list');
		await page.keyboard.press('Enter');
		await still();
		await type('cd in');
		await offers('inner');
		await line('cd ..');
		await page.keyboard.press('Enter');
		await still();
	});

	await check('Tab goes over the folders, and with none it is of the shell', async () => {
		await line('ls tw');
		await page.keyboard.press('Escape');
		await page.keyboard.press('Tab');
		await offers('two words');
		await page.keyboard.press('ArrowRight');
		await offers('inner');
		await shot('walk');
		await page.keyboard.press('ArrowLeft');
		await offers('two words');
		await page.keyboard.press('Escape');
		// a name nobody has: the shell is given the key, and nothing is run
		await line('ls zzz');
		await page.keyboard.press('Tab');
		await none('something was offered');
		await line('');
	});

	await check('what was run in the folder is offered there again', async () => {
		await line('git log --oneline');
		await page.keyboard.press('Enter');
		await still();
		await type('git l');
		await offers('git log --oneline');
		await shot('past');
	});

	await check('a line of the history opens nothing', async () => {
		await line('');
		await page.keyboard.press('ArrowUp');
		await none('it opened');
		if (!(await screen()).trimEnd().endsWith('git log --oneline'))
			throw new Error('the arrow was not of the shell');
	});

	await check('nothing is offered inside a program', async () => {
		await line('node');
		await page.keyboard.press('Enter');
		await until('node did not start', async () =>
			/Welcome to Node/u.test(await screen()));
		await type('git sw');
		await none('it was offered in node');
		await page.keyboard.press('Control+C');
		await page.keyboard.press('Control+C');
		await page.keyboard.press('Control+D');
		await sleep(900);
	});

	await check('Enter runs what is written, not what is offered', async () => {
		await line('git statu');
		await offers('status');
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Enter');
		await until('it ran something else', async () =>
			/'statu' is not a git command/u.test(await screen()));
	});

	await check('the list is there at once', async () => {
		for (let round = 0; round < 6; round++) {
			await line('git s');
			await offers('status');
			await page.keyboard.press('Escape');
			await sleep(100);
			times.push(
				await page.evaluate(async () => {
					const from = performance.now();
					const field = document.querySelector(
						'[data-active] .xterm-helper-textarea',
					);

					field.dispatchEvent(
						new KeyboardEvent('keydown', {
							bubbles: true,
							cancelable: true,
							ctrlKey: true,
							key: ' ',
						}),
					);
					while (
						!document.querySelector('[data-completions] [role="option"]') &&
						performance.now() - from < 2000
					)
						await new Promise((next) => {
							setTimeout(next, 2);
						});

					return Math.round(performance.now() - from);
				}),
			);
		}

		const middle = times.toSorted((one, other) => one - other)[3];

		if (middle > 50) throw new Error(`it takes ${middle} ms`);
	});

	const kept = join(config, 'data', 'terminal-lines.json');

	await check('what looks like a secret is not kept', async () => {
		await line('echo password=abc');
		await page.keyboard.press('Enter');
		await sleep(700);
		if (!existsSync(kept)) throw new Error('nothing is kept');
		if (readFileSync(kept, 'utf8').includes('abc'))
			throw new Error('it was kept');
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
	rmSync(root, { force: true, maxRetries: 8, recursive: true, retryDelay: 400 });
}

const ok = results.length > 0 && results.every((one) => one.ok);

console.log(JSON.stringify({ name, ok, results: results.filter((one) => !one.ok), passed: results.filter((one) => one.ok).length, times }, null, 1));
process.exit(ok ? 0 : 1);
