#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`): that a link of a
 * terminal opens only with Ctrl and without asking; that what its program selected can
 * be copied; what the status bar says of terminals, their Node, agents, commands, files
 * and ports, and how it is chosen; and that Claude opens from the menu of a tab.
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/status-check.mjs [--shots <dir>]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { goToSetting, leaveSettings } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const url = process.env.VEKTORA_URL ?? 'http://localhost:1420';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];

const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 6).join(' / '),
			name,
			ok: false,
		});
	}
};

const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

try {
	const context = await browser.newContext({
		locale: 'en-US',
		permissions: ['clipboard-read', 'clipboard-write'],
		viewport: { height: 780, width: 1240 },
	});
	// a file that is saved meanwhile does not load the page again under the check
	await context.routeWebSocket(/./u, () => undefined);

	const page = await context.newPage();
	const tabs = page.getByRole('tab');
	const status = page.locator('[data-status-bar]');
	const terminal = page.locator('[data-pane]').first();
	const shot = async (name) => {
		if (!shots) return;

		// what was opened, or painted anew, has settled
		await page.waitForTimeout(350);
		await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const run = async (text) => {
		await page
			.getByRole('button', { name: 'Search or run a command' })
			.click();
		await page.getByRole('combobox', { name: 'Search' }).fill(text);
		await page.keyboard.press('Enter');
	};
	/** Gives the keyboard back to the terminal: a panel leaves it to its button. */
	const toTerminal = () =>
		page
			.locator('[data-pane][data-active]')
			.click({ position: { x: 300, y: 300 } });
	const line = async (text) => {
		await page.keyboard.type(text);
		await page.keyboard.press('Enter');
		await page.waitForTimeout(150);
	};
	const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
	const opened = () => page.evaluate(() => globalThis.__vektoraOpened ?? []);
	/** Where a text of the terminal is, by its row: every cell is as large. */
	const at = (text) =>
		page.evaluate((wanted) => {
			const screen = document.querySelector('.xterm-screen');
			const box = screen.getBoundingClientRect();
			const [text] = Object.values(globalThis.__vektoraTerminals());
			const row = text
				.split('\n')
				.findLastIndex((one) => one.startsWith(wanted));
			const [rows] = globalThis.__vektoraRows();

			return {
				x: box.left + 12,
				y: box.top + (row + 0.5) * (box.height / rows),
			};
		}, text);

	page.setDefaultTimeout(5000);
	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
	page.on('dialog', (dialog) => {
		problems.push(`dialog: ${dialog.message()}`);
		void dialog.dismiss();
	});

	await page.goto(url, { timeout: 30_000, waitUntil: 'networkidle' });
	await page.evaluate(() => document.fonts.ready);
	await page.getByRole('button', { exact: true, name: 'New tab' }).click();
	await tabs.first().waitFor();
	await page.waitForTimeout(400);

	for (const [kind, text, uri] of [
		['marked', 'MARKED', 'https://example.com/marked'],
		[
			'written',
			'https://example.com/written',
			'https://example.com/written',
		],
	])
		await check(`a ${kind} link opens with Ctrl, and only so`, async () => {
			if (kind === 'marked') await line('links');

			const { x, y } = await at(text);

			await page.mouse.move(x, y, { steps: 3 });
			await page.waitForTimeout(250);
			await page.mouse.click(x, y);
			await page.waitForTimeout(150);
			expect(!(await opened()).includes(uri), 'a plain click opened it');
			await page.keyboard.down('Control');
			await page.mouse.click(x, y);
			await page.keyboard.up('Control');
			await page.waitForTimeout(150);
			expect((await opened()).includes(uri), `opened: ${await opened()}`);
			await page.mouse.click(x, y, { button: 'right' });
			await page.getByRole('menuitem', { name: 'Copy the link' }).click();
			expect((await clipboard()) === uri, `copied: ${await clipboard()}`);
		});

	await check(
		'what its program selected is copied, and by the menu too',
		async () => {
			const copy = page.getByRole('menuitem', { name: /^Copy/u });

			await terminal.click({
				button: 'right',
				position: { x: 300, y: 400 },
			});
			expect(
				(await copy.getAttribute('aria-disabled')) === 'true' ||
					(await copy.isDisabled()),
				'there was nothing to copy',
			);
			await page.keyboard.press('Escape');
			await page.waitForTimeout(150);
			await line('copy of Claude');
			expect(
				(await clipboard()) === 'of Claude',
				`has ${await clipboard()}`,
			);
			await page.evaluate(() => navigator.clipboard.writeText('other'));
			await terminal.click({
				button: 'right',
				position: { x: 300, y: 400 },
			});
			await shot('menu');
			await copy.click();
			await page.waitForTimeout(100);
			expect(
				(await clipboard()) === 'of Claude',
				`has ${await clipboard()}`,
			);
		},
	);

	await check('how the last command went', async () => {
		await line('done 0');
		await status.locator('[title^="The last command took"]').waitFor();
		await line('done 3');
		await status
			.locator('[title^="The last command failed with code 3"]')
			.waitFor();
	});

	const shell = status.locator('[data-status-shell]');
	const runtime = status.locator('[data-status-runtime]');
	const theme = (name) =>
		page.evaluate((value) => {
			document.documentElement.dataset.theme = value;
		}, name);
	/** What it says to who cannot see: the bar shows the icons alone. */
	const runtimeSays = async (label) => {
		const said = () => runtime.getAttribute('aria-label');

		for (let left = 50; left > 0; left--) {
			if ((await runtime.count()) > 0 && (await said()) === label) {
				const words = await runtime.textContent();

				expect(words === '', `the bar has words: ${words}`);

				return;
			}
			await page.waitForTimeout(100);
		}
		throw new Error(`not ${label}: ${await said()}`);
	};

	await check(
		'what kind of terminal it is, and another like it',
		async () => {
			expect(
				(await shell.textContent()) === '' &&
					(await shell.getAttribute('aria-label')) ===
						'Terminal: PowerShell' &&
					(await shell.locator('[data-program="pwsh"]').count()) ===
						1,
				`says ${await shell.textContent()}`,
			);
			await line('cd ~/projects/plain');
			await shell.click();

			const panel = page.getByRole('dialog', { name: 'Terminal' });

			await panel.getByText('pwsh.exe -NoLogo').waitFor();
			await panel.getByText('~/projects/plain').waitFor();
			await shot('shell-light');
			await panel
				.getByRole('button', { name: 'Open another like it' })
				.click();
			await tabs.nth(1).waitFor();
			await panel.waitFor({ state: 'hidden' });
			await page.waitForTimeout(400);
			await shell.click();
			await panel.getByText('~/projects/plain').waitFor();
			await page.keyboard.press('Escape');
			await toTerminal();
			await line('exit');
			await tabs.nth(1).waitFor({ state: 'detached' });
		},
	);

	await check('the Node of the terminal, as it changes', async () => {
		await line('cd ~/projects/api');
		await runtimeSays('Node 22.11');
		expect(
			(await runtime.getAttribute('title')) === 'Node',
			'its hint is not its name alone',
		);
		expect(
			(await runtime.getAttribute('data-usage')) === null,
			'it warns with the Node that is asked for',
		);
		await line('use 20.9.0');
		await runtimeSays('Node 20.9. The project asks for Node 22');
		await status
			.getByRole('button', {
				name: 'Node 20.9. The project asks for Node 22',
			})
			.click();

		const panel = page.getByRole('dialog', {
			name: 'What runs your code here',
		});

		for (const text of [
			'20.9.0',
			/fnm_multishells/u,
			'.nvmrc',
			'Admits Node >=20',
		])
			await panel.getByText(text).waitFor();
		await shot('runtime-light');
		await theme('dark');
		await shot('runtime-dark');
		await theme('light');
		await page.keyboard.press('Escape');
		await panel.waitFor({ state: 'hidden' });
		await toTerminal();
	});

	await check('the others, only where a project is of theirs', async () => {
		await line('cd ~/projects/bun-deno-python-plain');
		await runtimeSays('Node 20.9, Bun 1.3, Deno 2.5, Python');
		expect(
			(await runtime.locator('svg, img').count()) === 4,
			'not an icon for each',
		);
		await shot('runtime-many');
		await runtime.click();
		await page.getByText('It did not say its version').waitFor();
		await shot('runtime-many-panel');
		await page.keyboard.press('Escape');
		await toTerminal();
		await line('cd ~/projects/plain');
		await runtimeSays('Node 20.9');
	});

	await check('nothing is asked while nothing happens', async () => {
		const asked = () => page.evaluate(() => globalThis.__vektoraRuntimes);

		await page.waitForTimeout(1200);

		const before = await asked();

		await page.waitForTimeout(3000);
		expect(
			before > 0 && (await asked()) === before,
			`asked ${before} times, then ${await asked()}`,
		);
	});

	await check('a narrow window drops both before the rest', async () => {
		const branch = status.getByRole('button', { name: /^Branch/u });

		for (const width of [1180, 1100, 700]) {
			await page.setViewportSize({ height: 780, width });
			await page.waitForTimeout(200);

			const isShown = await runtime.isVisible();
			const fits = await status.evaluate(
				(bar) => bar.scrollWidth <= bar.clientWidth,
			);

			await shot(`narrow-${width}`);
			expect(isShown === width >= 1152, `at ${width}: ${isShown}`);
			expect(
				(await shell.isVisible()) === isShown,
				`at ${width} the shell does not go with it`,
			);
			if (isShown) expect(fits, `at ${width} the bar does not fit`);
			expect(await branch.isVisible(), `no branch at ${width}`);
		}
		await page.setViewportSize({ height: 780, width: 1240 });
	});

	await check('WSL says its type, and nothing of its Node', async () => {
		const settings = page.getByRole('dialog', { name: 'Settings' });

		await page
			.getByRole('button', { exact: true, name: 'Settings' })
			.click();
		await goToSetting(settings, 'shells');
		await settings.getByRole('button', { name: 'Add profile' }).click();

		const form = page.getByRole('dialog', { name: 'New profile' });

		await form.getByLabel(/^Name/u).fill('My Ubuntu');
		await form.getByLabel(/^Command/u).fill('wsl.exe');
		await form.getByLabel(/^Arguments/u).fill('-d\nUbuntu');
		await form.getByRole('button', { name: 'Save' }).click();
		await form.waitFor({ state: 'hidden' });
		await leaveSettings(page);
		await run('My Ubuntu');
		await tabs.nth(1).waitFor();
		await status
			.getByRole('button', { name: 'Terminal: My Ubuntu' })
			.waitFor();
		await page.waitForTimeout(700);
		expect((await runtime.count()) === 0, 'it says a Node');
		await shot('wsl');
		await line('exit');
		await tabs.nth(1).waitFor({ state: 'detached' });
		await runtimeSays('Node 20.9');
	});

	await check('the ports that are open', async () => {
		await line('work');
		await status
			.getByRole('button', { name: /^:51\d\d$/u })
			.click({ timeout: 8000 });
		await page.getByRole('button', { name: /^localhost:51/u }).click();
		expect(
			(await opened()).some((one) =>
				one.startsWith('http://localhost:51'),
			),
			'the port was not opened',
		);
		await tabs.first().click();
		await page.keyboard.press('Control+c');
	});

	await check(
		'Claude opens from the menu of a tab, on what was had too',
		async () => {
			// each in a tab of its own, in the place of its shell
			for (const [index, name] of [
				[1, 'Open Claude here'],
				[2, 'Continue with Claude'],
			]) {
				await page
					.getByRole('button', { exact: true, name: 'New tab' })
					.click();
				await tabs.nth(index).waitFor();
				// its folder is known once its shell says it
				await page.waitForTimeout(800);
				await page
					.locator('[role="tab"][aria-selected="true"]')
					.first()
					.click({ button: 'right' });
				if (index === 1) await shot('tab-menu');
				await page.getByRole('menuitem', { name }).click();
				await page.locator('[data-agent-bar]:visible').waitFor();
			}
			await page.locator('[data-agent-bar][data-free]').waitFor();
		},
	);

	await check('the agents and the context of the current one', async () => {
		await status.getByRole('button', { name: /^Context 18%/u }).click();
		await page.getByRole('button', { name: 'Sum it up now' }).click();
		await page.waitForFunction(() =>
			Object.values(globalThis.__vektoraTerminals())
				.join('\n')
				.includes('/compact'),
		);
		await status.locator('[title="Agents"]').click();
		await page
			.getByRole('dialog', { name: 'Agents' })
			.getByRole('listitem')
			.first()
			.waitFor();
		await shot('agents');
		await page.keyboard.press('Escape');
	});

	await check('the zoom can be there only while it is changed', async () => {
		const zoom = status.getByRole('group', { name: 'Interface' });
		const settings = page.getByRole('dialog', { name: 'Settings' });
		const choose = async (name) => {
			await page.keyboard.press('Control+,');
			await goToSetting(settings, 'panels/status');
			await settings
				.getByRole('radiogroup', { name: 'Show the zoom' })
				.getByRole('radio', { name })
				.click();
			await leaveSettings(page);
		};

		await zoom.waitFor();
		await choose('If it is not 100%');
		await zoom.waitFor({ state: 'detached' });
		await choose('Always');
		await zoom.waitFor();
	});

	await check('what it shows is chosen with a right click', async () => {
		await status.click({ button: 'right', position: { x: 420, y: 8 } });
		await shot('items');
		await page
			.getByRole('menuitemcheckbox', { name: 'Zoom' })
			.or(page.getByRole('menuitem', { name: 'Zoom' }))
			.first()
			.click();
		await status
			.getByRole('button', { name: /^Zoom/u })
			.first()
			.waitFor({ state: 'hidden' });
		// a pane of a terminal, to see that both are there before
		await tabs.first().click();
		for (const [name, item] of [
			['Type of terminal', shell],
			['Node version', runtime],
		]) {
			await item.waitFor();
			await status.click({ button: 'right', position: { x: 420, y: 8 } });
			await page
				.getByRole('menuitemcheckbox', { name })
				.or(page.getByRole('menuitem', { name }))
				.first()
				.click();
			await item.waitFor({ state: 'detached' });
		}
	});

	await check('where the cursor is in a file', async () => {
		await run('README.md');
		await page.waitForTimeout(500);
		await shot('file');
	});

	// in a window of its own: what the app takes is said before it starts
	await Promise.all(
		[
			['en-US', 'Sessions'],
			['es-CL', 'Sesiones'],
		].map(([locale, word]) =>
			check(`a lot of memory covers nothing: ${locale}`, async () => {
				const other = await browser.newContext({
					locale,
					viewport: { height: 780, width: 1920 },
				});
				const heavy = await other.newPage();
				const bar = heavy.locator('[data-status-bar]');

				heavy.on('pageerror', (error) =>
					problems.push(`page: ${error.message}`),
				);
				await other.routeWebSocket(/./u, () => undefined);
				await heavy.addInitScript((language) => {
					localStorage.setItem('ui.locale', language);
					globalThis.__vektoraMemory = { app: 1284, session: 1027 };
				}, locale);
				await heavy.goto(url, {
					timeout: 30_000,
					waitUntil: 'networkidle',
				});
				await heavy
					.getByRole('button', {
						exact: true,
						name: locale === 'en-US' ? 'New tab' : 'Nueva pestaña',
					})
					.click();
				// all of it in one figure, until it is asked for apart
				await bar
					.locator('[data-memory="together"]')
					.getByText(/^2[.,]3 GB$/u)
					.waitFor({ timeout: 15_000 });
				await heavy.keyboard.press('Control+,');
				await goToSetting(heavy, 'panels/status');
				await heavy
					.getByRole('radio', { name: /^(?:Apart|Por separado)$/u })
					.click();
				await heavy
					.getByRole('button', { exact: true, name: /^(?:Apply|Aplicar)$/u })
					.click();
				await heavy.keyboard.press('Escape');
				await bar.getByText(word).waitFor({ timeout: 15_000 });
				// the line of the last minutes is there from the second measure on
				await bar.locator('[data-area]').waitFor({ timeout: 15_000 });

				const faults = [];

				for (const density of ['compact', 'normal', 'touch'])
					for (const width of [
						700, 860, 960, 1100, 1240, 1500, 1920,
					]) {
						await heavy.setViewportSize({ height: 780, width });
						await heavy.evaluate((value) => {
							document.documentElement.dataset.density = value;
						}, density);
						await heavy.waitForTimeout(120);

						const found = await bar.evaluate((footer) => {
							const buttons = [
								...footer.querySelectorAll('button'),
							].filter((one) => one.getClientRects().length > 0);

							return [
								...buttons.flatMap((button) => {
									const end = Math.max(
										...[...button.children].map(
											(child) =>
												child.getBoundingClientRect()
													.right,
										),
									);
									const edge =
										button.getBoundingClientRect().right;

									return end > edge + 0.5
										? [
												`${button.textContent} by ${end - edge}`,
											]
										: [];
								}),
								...(footer.scrollWidth > footer.clientWidth
									? [
											`the bar by ${footer.scrollWidth - footer.clientWidth}`,
										]
									: []),
							];
						});

						if (found.length > 0)
							faults.push(
								`${density} ${width}: ${found.join(', ')}`,
							);
						if (shots && density === 'normal')
							await bar.screenshot({
								path: join(
									shots,
									`heavy-${locale}-${width}.png`,
								),
							});
					}

				await other.close();
				expect(faults.length === 0, faults.join(' | '));
			}),
		),
	);

	expect(problems.length === 0, problems.join('\n'));
} catch (error) {
	results.push({ error: String(error), name: 'the page', ok: false });
} finally {
	await browser.close();
}

console.log(JSON.stringify({ problems, results }, null, 2));
if (results.some(({ ok }) => !ok)) process.exit(1);
