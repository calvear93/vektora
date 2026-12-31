// @ts-check
/**
 * Checks, in the built app, what only the real core shows of an editor: who wrote the
 * lines of a file of thousands and what changed in it, how long a letter takes to be drawn
 * there with all of it off and all of it on, and that what is read of the VS Code of this
 * computer is only what the app may ask for. The app is started by this script with settings
 * of its own, on a repository made for it; VS Code is only read, and nothing is saved.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/editor-real-check.mjs [--shots <dir>] [--file <a file of a repository, to look at>]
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
const argument = (name) => {
	const at = process.argv.indexOf(name);

	return at === -1 ? undefined : process.argv[at + 1];
};
const shots = argument('--shots');
const looked = argument('--file');
const LINES = 6000;
/** The most a letter may take with everything on, in milliseconds: three frames. */
const BUDGET = 50;
const AIDS = [
	'inlineChanges',
	'authorInLine',
	'authorColumn',
	'colorSwatches',
	'anchors',
	'rainbowBrackets',
	'indentGuides',
];
const sleep = (time) =>
	new Promise((done) => {
		setTimeout(done, time);
	});

if (!exe) throw new Error('VEKTORA_EXE is the app to check');
if (shots) mkdirSync(shots, { recursive: true });

// the keys the core may give, from its own list
const allowed = new Set(
	/const KEYS: &\[&str\] = &\[([^\]]+)\]/u
		.exec(
			readFileSync(
				join(import.meta.dirname, '../src-tauri/src/vscode_user.rs'),
				'utf8',
			),
		)[1]
		.match(/[\w.]+/gu),
);
const root = mkdtempSync(join(tmpdir(), 'vektora-editor-'));
const repo = join(root, 'repo');
const file = join(repo, 'long.ts');
const line = (index) =>
	index % 40 === 0
		? `// TODO: look at ${index}`
		: `export const value${index} = { colour: '#4f7cff', items: [${index}, (${index} + 1)] };`;
const git = (...args) =>
	execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe' });
const problems = [];
const report = {};

mkdirSync(repo);
git('init', '-q');
git('config', 'user.name', 'Ana');
git('config', 'user.email', 'ana@example.com');
git('config', 'core.autocrlf', 'false');

const lines = Array.from({ length: LINES }, (_, index) => line(index + 1));

for (const at of [0, 1, 2]) {
	lines[at * 100] = `// written ${at}`;
	writeFileSync(file, `${lines.join('\n')}\n`);
	git('add', '-A');
	git('commit', '-q', '-m', `feat: step ${at}`);
}
// and what is not in a commit
lines.splice(20, 3);
lines[30] += ' // more';
writeFileSync(file, `${lines.join('\n')}\n`);

/** Has the app open a file with the aids of its editor on or off. */
const open = async (path, areOn, run, port) => {
	const configDir = mkdtempSync(join(root, 'config-'));

	writeFileSync(
		join(configDir, 'config.json'),
		JSON.stringify({
			editor: Object.fromEntries(AIDS.map((name) => [name, areOn])),
		}),
	);

	const app = spawn(exe, [path], {
		stdio: 'ignore',
		env: {
			...process.env,
			// the theme of the app is written in the folder of Claude: not in the one of the person
			CLAUDE_CONFIG_DIR: join(configDir, 'claude'),
			VEKTORA_CONFIG_DIR: configDir,
			WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
		},
	});
	let browser;

	try {
		for (let tries = 0; !browser; tries += 1)
			try {
				browser = await chromium.connectOverCDP(
					`http://127.0.0.1:${port}`,
				);
			} catch (error) {
				if (tries > 60) throw error;
				await sleep(250);
			}

		const page = browser
			.contexts()
			.flatMap((context) => context.pages())
			.find((candidate) => !candidate.url().startsWith('devtools://'));

		page.setDefaultTimeout(20_000);
		page.on('pageerror', (error) => problems.push(error.message));
		await page.locator('[data-code-viewer] .cm-line').nth(5).waitFor();
		await run(page);
	} finally {
		await browser?.close().catch(() => undefined);
		app.kill();
		await sleep(800);
	}
};

/** How long each letter takes from its key to the frame it is on, in milliseconds. */
const typing = async (page) => {
	await page
		.locator('[data-viewer-bar]')
		.getByRole('button', { exact: true, name: /^(?:Edit|Editar)$/u })
		.click();
	await page
		.locator('[data-code-viewer] .cm-line')
		.nth(12)
		.click({
			position: { x: 60, y: 8 },
		});
	await page.evaluate(() => {
		globalThis.__took = [];
		document.addEventListener(
			'keydown',
			() => {
				const from = performance.now();

				requestAnimationFrame(() =>
					setTimeout(() =>
						globalThis.__took.push(performance.now() - from),
					),
				);
			},
			true,
		);
	});
	for (const letter of 'const colour = 1; // TODO: a, b and c') {
		await page.keyboard.press(letter === ' ' ? 'Space' : letter);
		await sleep(30);
	}
	await sleep(200);

	const took = (await page.evaluate(() => globalThis.__took)).toSorted(
		(one, other) => one - other,
	);

	return {
		median: Math.round(took[Math.floor(took.length / 2)]),
		slow: Math.round(took[Math.floor(took.length * 0.95)]),
	};
};

try {
	await open(
		file,
		false,
		async (page) => {
			report.typingOff = await typing(page);

			// what is read of VS Code: names of settings, and never their values here
			const profiles = await page.evaluate(() =>
				globalThis.__TAURI_INTERNALS__.invoke('vscode_profiles'),
			);

			report.vscode = profiles.map(({ name, others, values }) => ({
				given: Object.keys(values).length,
				name,
				others,
			}));
			for (const { name, values } of profiles)
				for (const key of Object.keys(values))
					if (!allowed.has(key))
						problems.push(`${name} gives ${key}`);
		},
		9371,
	);
	await open(
		file,
		true,
		async (page) => {
			await page.locator('.cm-goneLines').first().waitFor();
			await page.getByText('feat: step 0').first().waitFor();
			await page.locator('.cm-swatch').first().waitFor();
			if (shots) await page.screenshot({ path: join(shots, 'long.png') });
			report.typingOn = await typing(page);
			if (report.typingOn.slow > BUDGET)
				problems.push(`a letter takes ${report.typingOn.slow} ms`);
		},
		9372,
	);
	if (looked)
		await open(
			looked,
			true,
			async (page) => {
				await page.locator('.cm-authorName').first().waitFor();
				await sleep(1500);
				if (shots)
					await page.screenshot({ path: join(shots, 'looked.png') });
			},
			9373,
		);
} catch (error) {
	problems.push(String(error).slice(0, 500));
} finally {
	rmSync(root, {
		force: true,
		maxRetries: 8,
		recursive: true,
		retryDelay: 250,
	});
}

console.log(JSON.stringify({ problems, report }, null, '\t'));
if (problems.length > 0) process.exitCode = 1;
