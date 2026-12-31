#!/usr/bin/env node
// @ts-check
/**
 * Checks, in the real app with the real Claude Code, that what is being written to an
 * agent is edited as any other text: the pointer puts the cursor, selects and drags, and
 * the usual keys select, cut, replace and undo. Claude has none of it: the app does it with
 * the keys Claude takes. It is told by the message the API gets, on both of its screens.
 *
 * Claude speaks to a server of this check that imitates its API and works with settings
 * of its own: nothing is sent, no tokens are spent, and nothing of the person is read or
 * written.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/claude-mouse-real-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CDP_PORT (9397, and the next one). The console of Microsoft (`conpty.dll`,
 * `OpenConsole.exe`) has to be beside the program, as the installer leaves it.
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
import { claudeEnv, claudeHome, serveClaude } from './claude-api.lib.mjs';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9397);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};
const LONG = `inicio ${'palabra '.repeat(22)}final cola`;

/** What is done in the box, and the message that is sent after it. */
const CASES = [
	[
		'a press puts the cursor there',
		'alpha Xomega',
		async (it) => {
			await it.type('alpha omega');
			await it.press('omega');
			await it.type('X');
		},
	],
	[
		'typing takes the place of the word pressed twice',
		'uno DOS tres',
		async (it) => {
			await it.type('uno dos tres');
			await it.press('dos', { at: 1, times: 2 });
			await it.type('DOS');
		},
	],
	[
		'all is selected, cut and pasted',
		'hola ñandú 😀\nlínea dos!',
		async (it) => {
			await it.lines('hola ñandú 😀', 'línea dos');
			await it.keys('Control+a', 'Control+x');
			await sleep(500);
			await it.keys('Control+v');
			await it.type('!');
		},
	],
	[
		'Shift and the arrows select, and Delete erases it',
		'abc',
		async (it) => {
			await it.type('abc def ghi');
			await it.keys(
				'Shift+ArrowLeft',
				'Control+Shift+ArrowLeft',
				'Control+Shift+ArrowLeft',
				'Delete',
			);
		},
	],
	[
		'a selection goes through a line that was cut',
		'inicio final cola',
		async (it) => {
			await it.type(LONG);
			await it.drag(['inicio', 6], ['final', 0]);
			await it.type(' ');
		},
	],
	[
		'and through several lines',
		'a ddd',
		async (it) => {
			await it.lines('aaa', 'bbb', '', 'ccc ddd');
			await it.drag(['aaa', 1], ['ccc', 3]);
			await it.keys('Backspace');
		},
	],
	[
		'what is selected is dragged on',
		'dos tresuno',
		async (it) => {
			await it.type('uno dos tres');
			await it.drag(['uno', 0], ['dos', 0]);
			await it.drag(['uno', 1], ['tres', 4]);
		},
	],
	[
		'and back',
		'tresuno dos',
		async (it) => {
			await it.type('uno dos tres');
			await it.drag(['tres', 0], ['tres', 4]);
			await it.drag(['tres', 1], ['uno', 0]);
		},
	],
	[
		'with Ctrl it is copied',
		'dosuno dos',
		async (it) => {
			await it.type('uno dos');
			await it.drag(['dos', 0], ['dos', 3]);
			await it.drag(['dos', 1], ['uno', 0], 'Control');
		},
	],
	[
		'a paste takes the place of what is selected',
		'uno PEGADO tres',
		async (it) => {
			await it.copy('PEGADO');
			await it.type('uno dos tres');
			await it.press('dos', { at: 1, times: 2 });
			await it.keys('Control+v');
		},
	],
	[
		'the menu cuts, and pastes where it was asked for',
		'dosuno  tres',
		async (it) => {
			await it.type('uno dos tres');
			await it.press('dos', { at: 1, times: 2 });
			await it.menu('dos', 'Cut');
			await it.menu('uno', 'Paste here');
		},
	],
	[
		'what was erased comes back',
		'uno dos tres',
		async (it) => {
			await it.type('uno dos tres');
			await sleep(1200);
			await it.keys('Control+a', 'Delete');
			await sleep(1200);
			await it.keys('Control+z');
		},
	],
	[
		'more text than what is in sight is erased whole',
		'limpio',
		async (it) => {
			await it.lines(...Array.from({ length: 45 }, (_, at) => `L${at}`));
			await it.keys('Control+a', 'Delete');
			await it.type('limpio');
			await sleep(1500);
		},
	],
	[
		'what is typed meanwhile waits its turn',
		'rápido y seguido',
		async (it) => {
			await it.type(LONG);
			await it.keys('Control+a', 'Delete');
			await it.type('rápido y seguido');
		},
	],
];

/**
 * Starts the app and an agent of it, and goes through the cases.
 *
 * @param {'default' | 'fullscreen'} tui - the screen Claude is told to use
 * @param {number} port - where the page is driven through
 */
const checkOn = async (tui, port) => {
	const root = mkdtempSync(join(tmpdir(), 'vektora-mouse-'));
	const work = join(root, 'AI.Harness.Demo');
	const config = join(root, 'config');
	const claude = join(root, 'claude');
	const settings = join(claude, 'settings.json');

	mkdirSync(work, { recursive: true });
	mkdirSync(config);
	writeFileSync(join(work, 'AGENTS.md'), '# Demo\n\nA harness to try.\n');
	claudeHome(claude, work);
	writeFileSync(
		settings,
		JSON.stringify({ ...JSON.parse(readFileSync(settings, 'utf8')), tui }),
	);
	writeFileSync(
		join(config, 'config.json'),
		JSON.stringify({
			agents: {
				access: { [work.replaceAll('\\', '/')]: { mode: 'default' } },
			},
			harnessRoots: [{ path: root, pattern: 'AI.Harness.*' }],
			window: { railOffered: true },
		}),
	);

	const said = [];
	const api = await serveClaude(({ text }) => {
		said.push(text);

		return { text: 'Hello' };
	});
	const env = { ...process.env, ...claudeEnv(api.url, claude) };

	for (const name of Object.keys(env))
		if (
			/^VEKTORA_(?:PANE|KEY|PORT|LINK)|^CLAUDE_CODE_SSE_PORT$/u.test(name)
		)
			delete env[name];

	const app = spawn(process.env.VEKTORA_EXE, [], {
		stdio: 'ignore',
		env: {
			...env,
			VEKTORA_CONFIG_DIR: config,
			WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
		},
	});
	let browser;

	try {
		for (let tries = 0; !browser; tries++)
			try {
				browser = await chromium.connectOverCDP(
					`http://127.0.0.1:${port}`,
				);
			} catch (error) {
				if (tries > 60) throw error;
				await sleep(500);
			}

		const page = browser
			.contexts()
			.flatMap((context) => context.pages())
			.find((one) => !one.url().startsWith('devtools'));

		page.setDefaultTimeout(15_000);
		await startTerminal(page);
		await page.keyboard.press('Control+Shift+K');
		await sleep(400);
		await page.keyboard.type('Start Demo');
		await page
			.locator('[role="option"]')
			.getByText('Demo')
			.first()
			.waitFor();
		await page.keyboard.press('Enter');
		await page.locator('[data-agent-bar]').waitFor();
		// Claude draws its box a moment after it starts
		await sleep(6000);
		await page
			.locator('[data-pane]:visible .xterm-screen')
			.last()
			.click({ position: { x: 40, y: 4 } });

		/** The middle of a cell of the box: the one of a word, some letters after it. */
		const pointOf = async (word, at = 0) => {
			await sleep(250);

			return page.evaluate(
				([word, at]) => {
					const rows = [
						...document.querySelectorAll('.xterm-rows'),
					].findLast((one) => one.getBoundingClientRect().width > 0);
					const all = [...rows.children];
					const row = all.findLast(
						({ textContent }) =>
							/^(?:❯|\s\s)/u.test(textContent) &&
							textContent.includes(word),
					);
					const screen = rows
						.closest('.xterm-screen')
						.getBoundingClientRect();
					// the lines of the box go from side to side: as many letters as columns
					const columns = Math.max(
						...all
							.map(({ textContent }) => textContent)
							.filter((text) => text.startsWith('──'))
							.map(({ length }) => length),
					);
					const width = screen.width / columns;
					const height = screen.height / all.length;

					return {
						x:
							screen.left +
							(row.textContent.indexOf(word) + at + 0.1) * width,
						y: screen.top + (all.indexOf(row) + 0.5) * height,
					};
				},
				[word, at],
			);
		};
		const it = {
			copy: (text) =>
				page.evaluate(
					(text) => navigator.clipboard.writeText(text),
					text,
				),
			drag: async ([word, at], [other, end], held) => {
				const from = await pointOf(word, at);
				const to = await pointOf(other, end);

				await page.mouse.move(from.x, from.y);
				await page.mouse.down();
				await page.mouse.move(to.x, to.y, { steps: 6 });
				if (held) await page.keyboard.down(held);
				await page.mouse.up();
				if (held) await page.keyboard.up(held);
				await sleep(700);
			},
			keys: async (...keys) => {
				for (const key of keys) await page.keyboard.press(key);
			},
			lines: async (...lines) => {
				for (const [index, line] of lines.entries()) {
					if (index > 0) await page.keyboard.press('Shift+Enter');
					await page.keyboard.type(line);
				}
				await sleep(200);
			},
			menu: async (word, name) => {
				const { x, y } = await pointOf(word);

				await page.mouse.click(x, y, { button: 'right' });
				await page.getByRole('menuitem', { name }).first().click();
				await sleep(700);
			},
			press: async (word, { at = 0, times = 1 } = {}) => {
				const { x, y } = await pointOf(word, at);

				await page.mouse.click(x, y, { clickCount: times });
				await sleep(300);
			},
			type: async (text) => {
				await page.keyboard.type(text);
				await sleep(150);
			},
		};

		for (const [name, want, run] of CASES) {
			said.length = 0;
			try {
				await run(it);
				await sleep(500);
				if (shots)
					await page.screenshot({
						path: join(shots, `${tui}-${results.length}.png`),
					});
				await page.keyboard.press('Enter');
				for (let tries = 0; said.length === 0 && tries < 50; tries++)
					await sleep(100);
				expect(
					said[0] === want,
					`the message is ${JSON.stringify(said[0])}, not ${JSON.stringify(want)}`,
				);
				results.push({ name: `${tui}: ${name}`, ok: true });
			} catch (error) {
				results.push({
					error: String(error).split('\n').slice(0, 4).join(' '),
					name: `${tui}: ${name}`,
					ok: false,
				});
				// what is left would be of the next one
				await page.keyboard.press('Escape');
				await it.keys('Control+a', 'Delete');
			}
			// it answers, and is ready for the next one
			await sleep(900);
		}
	} finally {
		await browser?.close().catch(() => undefined);
		api.close();
		try {
			execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], {
				stdio: 'ignore',
			});
		} catch {
			// it had ended
		}
		await sleep(1500);
		rmSync(root, {
			force: true,
			maxRetries: 10,
			recursive: true,
			retryDelay: 400,
		});
	}
};

// one after the other: they share the clipboard
for (const [index, tui] of /** @type {const} */ ([
	'default',
	'fullscreen',
]).entries())
	try {
		await checkOn(tui, port + index);
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 4).join(' '),
			name: `${tui}: the app starts`,
			ok: false,
		});
	}

console.log(JSON.stringify({ results }, null, 2));
process.exit(results.every(({ ok }) => ok) ? 0 : 1);
