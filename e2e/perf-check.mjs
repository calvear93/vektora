// @ts-check
/**
 * Measures how fast the interface of the real app answers: for each action, the time
 * from the click or the key to the first frame that shows its result, the time until
 * its animation rests, the slowest frame in between and the long tasks of the page.
 * The app must be started with a debugging port, best a release build:
 *
 *   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 vektora.exe
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/perf-check.mjs [--runs 5] [--budget]
 *
 * With `--budget` it fails when an action is over its budget. Env: VEKTORA_CDP.
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { goToSetting, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const endpoint = process.env.VEKTORA_CDP ?? 'http://127.0.0.1:9333';
const flag = (name) => {
	const at = process.argv.indexOf(name);

	return at === -1 ? undefined : (process.argv[at + 1] ?? '');
};
const RUNS = Number(flag('--runs') ?? 5);
const hasBudget = process.argv.includes('--budget');

/** The most an action may take until it shows (ms), and its slowest frame. */
const BUDGET = { frame: 50, shown: 150 };

const browser = await chromium.connectOverCDP(endpoint);

/**
 * Starts watching the page: the next click or key is the start of the action.
 *
 * @param page - the page of the app
 * @param selector - what the action shows
 * @param count - how many of them it shows
 */
const watch = (page, selector, count = 1) =>
	page.evaluate(
		([ready, least]) => {
			const state = {
				frames: [],
				last: 0,
				long: [],
				shown: null,
				start: null,
				settled: null,
			};
			const observer = new PerformanceObserver((list) => {
				for (const entry of list.getEntries())
					if (state.start !== null && entry.startTime >= state.start)
						state.long.push(Math.round(entry.duration));
			});

			observer.observe({ entryTypes: ['longtask'] });

			const begin = (event) => {
				if (state.start !== null) return;

				state.start = event.timeStamp;
				state.last = event.timeStamp;
			};

			addEventListener('pointerdown', begin, {
				capture: true,
				once: true,
			});
			addEventListener('keydown', begin, { capture: true, once: true });

			const frame = (now) => {
				if (state.start !== null) {
					state.frames.push(now - state.last);
					state.last = now;

					const found = document.querySelectorAll(ready);
					const target =
						found.length >= least ? found[found.length - 1] : null;

					if (target && state.shown === null)
						state.shown = now - state.start;

					if (target && state.shown !== null) {
						const isMoving = target
							.getAnimations({ subtree: true })
							.some(
								(animation) =>
									animation.playState === 'running' &&
									// what never stops, as an avatar that breathes, is no wait
									animation.effect?.getTiming().iterations !==
										Infinity,
							);

						if (!isMoving) {
							state.settled = now - state.start;
							observer.disconnect();
							window.__vektoraPerf = state;

							return;
						}
					}

					if (now - state.start > 3000) {
						observer.disconnect();
						window.__vektoraPerf = state;

						return;
					}
				}

				requestAnimationFrame(frame);
			};

			window.__vektoraPerf = null;
			requestAnimationFrame(frame);
		},
		[selector, count],
	);

const read = async (page) => {
	await page.waitForFunction(() => window.__vektoraPerf !== null, null, {
		timeout: 6000,
	});

	return page.evaluate(() => window.__vektoraPerf);
};

const median = (values) => {
	const sorted = [...values].sort((a, b) => a - b);

	return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

const results = [];

try {
	const page = browser
		.contexts()
		.flatMap((context) => context.pages())
		.find((candidate) => !candidate.url().startsWith('devtools://'));

	await startTerminal(page);

	if (!page) throw new Error('the app has no page');

	const button = (name) => page.getByRole('button', { exact: true, name });

	/**
	 * Measures an action several times.
	 *
	 * @param name - what is measured
	 * @param selector - what the action shows
	 * @param act - the action
	 * @param undo - what puts the app back
	 * @param count - how many of what it shows there must be
	 */
	const measure = async (name, selector, act, undo, count = 1) => {
		const runs = [];

		for (let run = 0; run < RUNS; run++) {
			await watch(page, selector, count);
			await act();
			runs.push(await read(page));
			await undo();
			await page.waitForTimeout(350);
		}

		const shown = median(runs.map((run) => run.shown ?? 3000));
		const frame = median(runs.map((run) => Math.max(0, ...run.frames)));

		results.push({
			name,
			frame: Math.round(frame),
			longTasks: runs
				.map((run) => run.long)
				.filter((long) => long.length),
			ok: shown <= BUDGET.shown && frame <= BUDGET.frame,
			settled: Math.round(median(runs.map((run) => run.settled ?? 3000))),
			shown: Math.round(shown),
		});
	};

	const dialog = page.getByRole('dialog');
	const close = async () => {
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'detached' });
	};

	await measure(
		'open the settings',
		'dialog[open]',
		() => button('Settings').click(),
		close,
	);

	await button('Settings').click();
	await dialog.waitFor();

	for (const section of ['appearance', 'tabs', 'agents', 'terminal'])
		await measure(
			`settings: ${section}`,
			`dialog[open] [role="tab"][aria-selected="true"][data-section="${section}"]`,
			() => goToSetting(dialog, section),
			async () => {
				await goToSetting(
					dialog,
					section === 'terminal' ? 'tabs' : 'terminal',
				);
			},
		);

	await close();

	await measure(
		'open the quick panel',
		'[role="option"]',
		() => page.keyboard.press('Control+Shift+P'),
		close,
	);

	await measure(
		'split the terminal',
		'[data-pane]',
		() => button('Split').click(),
		async () => {
			await page.keyboard.press('Control+Shift+W');
			await page.waitForTimeout(300);
		},
		2,
	);
} finally {
	await browser.close();
}

const failed = hasBudget ? results.filter((result) => !result.ok).length : 0;

console.log(JSON.stringify({ budget: BUDGET, failed, results }, null, 2));
process.exit(failed ? 1 : 0);
