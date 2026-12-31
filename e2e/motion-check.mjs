// @ts-check
/**
 * Measures what the moving parts of the interface cost in the real app: for each action,
 * how many times the page was laid out and its styles worked out again, how long that and
 * its scripts took, and its slowest frame. It starts the app itself, with settings of its
 * own, so two builds can be told apart with the same steps:
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/motion-check.mjs [--runs 5] [--out <file.json>]
 *
 * It only measures: nothing here fails. The numbers of two runs are compared by who reads
 * them (`--out` keeps them).
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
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

if (!exe) throw new Error('VEKTORA_EXE says which app is measured');

const flag = (name) => {
	const at = process.argv.indexOf(name);

	return at === -1 ? undefined : (process.argv[at + 1] ?? '');
};
const RUNS = Number(flag('--runs') ?? 5);
const out = flag('--out');
const sleep = (ms) =>
	new Promise((done) => {
		setTimeout(done, ms);
	});

const home = mkdtempSync(join(tmpdir(), 'vektora-motion-'));
const configDir = join(home, 'config');
const root = join(home, 'work');
const port = 9500 + Math.floor(Math.random() * 300);

mkdirSync(configDir);
mkdirSync(root);
for (let count = 0; count < 40; count++)
	writeFileSync(join(root, `file-${count}.md`), `# File ${count}\n`);
writeFileSync(
	join(configDir, 'config.json'),
	JSON.stringify({
		window: {
			railOffered: true,
		},
	}),
);

const app = spawn(exe, [root], {
	env: {
		...process.env,
		// the theme of the app is written in the folder of Claude: not in the one of the person
		CLAUDE_CONFIG_DIR: join(configDir, 'claude'),
		VEKTORA_CONFIG_DIR: configDir,
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
	},
	stdio: 'ignore',
});

const median = (values) => {
	const sorted = [...values].sort((a, b) => a - b);

	return sorted[Math.floor(sorted.length / 2)] ?? 0;
};
const results = [];
let browser;

try {
	for (let tries = 0; !browser; tries += 1)
		try {
			browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
		} catch (error) {
			if (tries > 80) throw error;

			await sleep(300);
		}

	let page;

	for (let tries = 0; !page && tries < 80; tries += 1) {
		page = browser
			.contexts()
			.flatMap((context) => context.pages())
			.find((one) => !one.url().startsWith('devtools://'));
		if (!page) await sleep(300);
	}

	page.setDefaultTimeout(15_000);
	await page.getByRole('tab').first().waitFor();
	await sleep(3000);

	const session = await page.context().newCDPSession(page);

	await session.send('Performance.enable');

	const metrics = async () => {
		const { metrics: all } = await session.send('Performance.getMetrics');

		return Object.fromEntries(all.map(({ name, value }) => [name, value]));
	};
	/** Watches the frames of the page until it is told to stop. */
	const frames = {
		start: () =>
			page.evaluate(() => {
				const state = { frames: [], isOn: true, last: performance.now() };
				const frame = (now) => {
					state.frames.push(now - state.last);
					state.last = now;
					if (state.isOn) requestAnimationFrame(frame);
				};

				globalThis.__vektoraFrames = state;
				requestAnimationFrame(frame);
			}),
		stop: () =>
			page.evaluate(() => {
				const state = globalThis.__vektoraFrames;

				state.isOn = false;

				return state.frames.slice(1);
			}),
	};

	/**
	 * Measures an action several times.
	 *
	 * @param name - what is measured
	 * @param act - the action, with the time its motion takes in it
	 * @param undo - what puts the app back, when something does
	 */
	const measure = async (name, act, undo) => {
		const runs = [];

		for (let run = 0; run < RUNS; run++) {
			const before = await metrics();

			await frames.start();
			await act();

			const seen = await frames.stop();
			const after = await metrics();

			runs.push({
				frame: Math.max(0, ...seen),
				layoutMs: (after.LayoutDuration - before.LayoutDuration) * 1000,
				layouts: after.LayoutCount - before.LayoutCount,
				over: seen.filter((one) => one > 34).length,
				scriptMs: (after.ScriptDuration - before.ScriptDuration) * 1000,
				styleMs:
					(after.RecalcStyleDuration - before.RecalcStyleDuration) *
					1000,
				styles: after.RecalcStyleCount - before.RecalcStyleCount,
			});
			await undo?.();
			await sleep(400);
		}

		const of = (key) => Math.round(median(runs.map((run) => run[key])) * 10) / 10;

		results.push({
			name,
			layouts: of('layouts'),
			layoutMs: of('layoutMs'),
			styles: of('styles'),
			styleMs: of('styleMs'),
			scriptMs: of('scriptMs'),
			slowestFrame: of('frame'),
			framesOver34: of('over'),
		});
	};
	const button = (name) => page.getByRole('button', { exact: true, name });
	/** Drags something sideways or down, a little at a time, as a hand does. */
	const drag = async (locator, { dx = 0, dy = 0 }, steps = 40) => {
		const box = await locator.boundingBox();

		if (!box) throw new Error('nothing to drag');

		const x = box.x + box.width / 2;
		const y = box.y + box.height / 2;

		await page.mouse.move(x, y);
		await page.mouse.down();
		for (let step = 1; step <= steps; step++) {
			await page.mouse.move(
				x + (dx * step) / steps,
				y + (dy * step) / steps,
			);
			await sleep(12);
		}
		await page.mouse.up();
		await sleep(150);
	};

	// something in the middle that is laid out again when a bar moves
	await page.keyboard.press('Control+Shift+E');
	await sleep(600);

	const left = page.locator('[data-side="left"]').filter({
		has: page.locator('[role="separator"]'),
	});
	const isLeftOpen = async () =>
		(await left.first().getAttribute('data-open')) !== null;

	if (!(await isLeftOpen())) await button('Left bar').click();
	await sleep(600);

	await measure('close and open the left bar', async () => {
		await button('Left bar').click();
		await sleep(450);
		await button('Left bar').click();
		await sleep(450);
	});

	const edge = left.first().locator('> [role="separator"]');

	await measure(
		'drag the edge of the left bar',
		() => drag(edge, { dx: 120 }),
		() => drag(edge, { dx: -120 }, 4),
	);

	await measure('hover the tabs, and leave', async () => {
		const tab = page.locator('[data-tab-id]').first();

		await tab.hover();
		await sleep(500);
		await page.mouse.move(700, 400);
		await sleep(500);
	});

	await measure(
		'open a menu over the terminal',
		async () => {
			await page.mouse.click(700, 400, { button: 'right' });
			await sleep(450);
		},
		async () => {
			await page.keyboard.press('Escape');
		},
	);

	await measure(
		'open the search',
		async () => {
			await page.keyboard.press('Control+Shift+P');
			await sleep(450);
		},
		async () => {
			await page.keyboard.press('Escape');
		},
	);

	await button('Split').click();
	await sleep(800);

	const divider = page
		.locator('[data-tab-panes] [role="separator"], main [role="separator"]')
		.first();

	if (await divider.count())
		await measure(
			'drag the divider of two panes',
			() => drag(divider, { dx: 160 }),
			() => drag(divider, { dx: -160 }, 4),
		);

	await measure('click in a terminal', async () => {
		for (let count = 0; count < 6; count++) {
			await page.mouse.click(600 + count * 5, 300);
			await sleep(60);
		}
	});

	await measure('move the pointer over the lists', async () => {
		for (let step = 0; step < 60; step++) {
			await page.mouse.move(120 + (step % 5) * 20, 140 + step * 8);
			await sleep(10);
		}
		await sleep(700);
	});
} finally {
	await browser?.close().catch(() => undefined);
	app.kill();
}

const report = JSON.stringify({ exe, results, runs: RUNS }, null, 2);

if (out) writeFileSync(out, report);
console.log(report);
