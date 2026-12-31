// @ts-check
/**
 * Measures what the built app costs while nobody touches it, and how fast it starts
 * and goes from a tab to another: the time until it paints, the processor and memory
 * of the app (without what its terminals run), and how many times git is run. The app
 * is started by this script with settings of its own, on a repository made for it, with
 * its git on show.
 *
 * It takes about two minutes. The figures are of this computer: they are for comparing two
 * builds on it, one after the other.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/perf-real-check.mjs [--terminals 6] [--rest 20000] [--budget]
 *
 * With `--budget` it fails when a figure is over its budget.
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
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9361);
const flag = process.argv.indexOf('--terminals');
const TERMINALS = Number(flag === -1 ? 6 : process.argv[flag + 1]);

/** The most each figure may be: well over what a common computer takes. */
const BUDGET = {
	cpuPercent: 6,
	diffMs: 80,
	// it opens the pane too
	firstDiffMs: 400,
	firstPaintMs: 4000,
	panelFrameMs: 80,
	tabFrameMs: 120,
};

/** How long the app is left alone to be measured, in milliseconds. */
const quiet = process.argv.indexOf('--rest');
const REST = Number(quiet === -1 ? 20_000 : process.argv[quiet + 1]);

/**
 * What the browser and the shells take to be done with their start, in milliseconds:
 * measured before, it is the start what is measured.
 */
const SETTLE = 20_000;

if (!exe) throw new Error('VEKTORA_EXE says which app is measured');

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const home = mkdtempSync(join(tmpdir(), 'vektora-perf-'));
const repo = join(home, 'repo');
const traces = join(home, 'traces');
const configDir = join(home, 'config');
const git = (...args) =>
	execFileSync('git', args, { cwd: repo, stdio: 'ignore' });

for (const folder of [repo, traces, configDir]) mkdirSync(folder);

for (let folder = 0; folder < 20; folder += 1) {
	mkdirSync(join(repo, `part-${folder}`));

	for (let file = 0; file < 20; file += 1)
		writeFileSync(
			join(repo, `part-${folder}`, `file-${file}.ts`),
			`export const value = ${folder * file};\n`.repeat(40),
		);
}

git('init', '--quiet', '-b', 'main');
git('config', 'user.name', 'Vektora Test');
git('config', 'user.email', 'test@vektora.invalid');
git('add', '-A');
git('commit', '--quiet', '-m', 'chore: start');
for (let file = 0; file < 6; file += 1)
	writeFileSync(
		join(repo, 'part-0', `file-${file}.ts`),
		`export const value = ${file + 1};\n`.repeat(30),
	);

writeFileSync(join(configDir, 'config.json'), JSON.stringify({}));

const startedAt = Date.now();
const app = spawn(exe, [repo], {
	env: {
		...process.env,
		// the theme of the app is written in the folder of Claude: not in the one of the person
		CLAUDE_CONFIG_DIR: join(configDir, 'claude'),
		VEKTORA_CONFIG_DIR: configDir,
		// each run of git leaves a file here
		GIT_TRACE2_EVENT: traces,
		// each run has a profile of its own, and the browser fills a new one by itself for
		// a minute: up to a tenth of a processor that is not of the app
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: [
			`--remote-debugging-port=${port}`,
			'--disable-background-networking',
			'--disable-component-update',
		].join(' '),
	},
	stdio: 'ignore',
});
let browser;

try {
	for (let tries = 0; !browser; tries += 1)
		try {
			browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
		} catch (error) {
			if (tries > 60) throw error;

			await sleep(250);
		}

	const page = browser
		.contexts()
		.flatMap((context) => context.pages())
		.find((candidate) => !candidate.url().startsWith('devtools://'));

	page.setDefaultTimeout(30_000);
	await page.getByRole('main').waitFor();

	const paint = await page.evaluate(async () => {
		const first = () =>
			performance.getEntriesByName('first-contentful-paint')[0];

		while (!first()) await new Promise((done) => setTimeout(done, 50));

		return performance.timeOrigin + first().startTime;
	});
	const script = await page.evaluate(() =>
		performance
			.getEntriesByType('resource')
			.filter(({ name }) => /\.js(\?|$)/u.test(name))
			.reduce((sum, entry) => sum + entry.decodedBodySize, 0),
	);

	// the folder it was started with opens a bar: once it has, no other write comes
	await page.getByRole('tab').first().waitFor();
	await sleep(1500);
	await page.evaluate(() =>
		localStorage.setItem(
			'vektora.bars',
			JSON.stringify({
				left: { open: true, view: 'git', width: 300 },
				right: { open: true, view: 'agents', width: 264 },
			}),
		),
	);
	await page.reload();
	await startTerminal(page);
	await page.locator('section[data-view="git"]').waitFor();
	await sleep(SETTLE);

	const measure = () =>
		page.evaluate(() =>
			window.__TAURI_INTERNALS__.invoke('performance', {}),
		);
	/** What the app takes in a while in which nobody touches it. */
	const rest = async () => {
		const runs = readdirSync(traces).length;
		const before = await measure();
		const from = Date.now();

		await sleep(REST);

		const after = await measure();
		const elapsed = Date.now() - from;

		return {
			appMegabytes: Math.round(after.app.bytes / 1024 / 1024),
			// of one processor
			cpuPercent: Number(
				(
					((after.app.cpuMs - before.app.cpuMs) / elapsed) *
					100
				).toFixed(2),
			),
			gitRunsPerMinute: Math.round(
				((readdirSync(traces).length - runs) / elapsed) * 60_000,
			),
		};
	};
	const one = await rest();

	for (let opened = 1; opened < TERMINALS; opened += 1) {
		await page
			.getByRole('button', { exact: true, name: 'New tab' })
			.first()
			.click();
		await page.waitForFunction(
			(count) =>
				document.querySelectorAll('[role="tab"]').length === count,
			opened + 1,
		);
	}

	await sleep(SETTLE);

	const many = await rest();
	const tabs = await page.evaluate(async () => {
		const frame = () =>
			new Promise((done) => {
				requestAnimationFrame(done);
			});
		const shown = [];
		let slowest = 0;

		for (let turn = 0; turn < 24; turn += 1) {
			const all = [...document.querySelectorAll('[role="tab"]')];
			const next = all[turn % all.length];
			const from = performance.now();
			let last = from;

			next.click();

			for (let count = 0; count < 8; count += 1) {
				await frame();

				const now = performance.now();

				if (count === 1) shown.push(now - from);
				slowest = Math.max(slowest, now - last);
				last = now;
			}
		}

		shown.sort((one, other) => one - other);

		return {
			medianMs: Math.round(shown[Math.floor(shown.length / 2)]),
			slowestFrameMs: Math.round(slowest),
		};
	});

	// the first terminal is the one in the repository
	await page.getByRole('tab').first().click();
	await sleep(1500);

	// from the press on a changed file to its changes on the page
	const diffs = [];

	for (let file = 0; file < 6; file += 1) {
		const row = page
			.locator('section[data-view="git"]')
			.getByText(`file-${file}.ts`, { exact: true })
			.first();

		await row.waitFor();
		diffs.push(
			await row.evaluate(async (element, value) => {
				const from = performance.now();

				element.click();
				while (
					![...document.querySelectorAll('.cm-content')].some(
						(one) =>
							one.textContent.includes(`value = ${value};`) &&
							one.checkVisibility(),
					) &&
					performance.now() - from < 5000
				)
					await new Promise((done) => {
						requestAnimationFrame(done);
					});

				return Math.round(performance.now() - from);
			}, file + 1),
		);
		await sleep(400);
	}

	// a side panel that opens and closes, with the terminal beside it
	const panels = await page.evaluate(async () => {
		const frame = () =>
			new Promise((done) => {
				requestAnimationFrame(done);
			});
		const button = [...document.querySelectorAll('header button')].find(
			(one) =>
				/right (side )?(bar|panel)/iu.test(
					`${one.getAttribute('aria-label')} ${one.title} ${one.textContent}`,
				),
		);
		let slowest = 0;

		for (let turn = 0; button && turn < 8; turn += 1) {
			let last = performance.now();
			const until = last + 400;

			button.click();
			while (last < until) {
				await frame();

				const now = performance.now();

				slowest = Math.max(slowest, now - last);
				last = now;
			}
		}

		return { found: Boolean(button), slowestFrameMs: Math.round(slowest) };
	});

	const figures = {
		cpuPercent: Math.max(one.cpuPercent, many.cpuPercent),
		diffMs: Math.max(...diffs.slice(1)),
		firstDiffMs: diffs[0],
		firstPaintMs: Math.round(paint - startedAt),
		panelFrameMs: panels.slowestFrameMs,
		tabFrameMs: tabs.slowestFrameMs,
	};
	const over = Object.keys(BUDGET).filter(
		(name) => figures[name] > BUDGET[name],
	);

	if (process.argv.includes('--budget') && over.length > 0)
		process.exitCode = 1;

	console.log(
		JSON.stringify(
			{
				diffs,
				over,
				panels,
				firstPaintMs: Math.round(paint - startedAt),
				many: { terminals: TERMINALS, ...many },
				one,
				startScriptKilobytes: Math.round(script / 1024),
				tabs,
			},
			null,
			2,
		),
	);
} finally {
	await browser?.close().catch(() => undefined);

	if (process.platform === 'win32')
		try {
			execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], {
				stdio: 'ignore',
			});
		} catch {
			// it had ended already
		}
	else app.kill();

	await sleep(1500);
	rmSync(home, {
		force: true,
		maxRetries: 10,
		recursive: true,
		retryDelay: 400,
	});
}
