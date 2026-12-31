#!/usr/bin/env node
/**
 * Checks, in the real app with the real Claude Code, the menu over what it offers while a
 * file or a command is named: it follows the keys, a press writes one, and nothing is
 * ever sent by it. Claude talks to a server of this check and has a folder of settings of
 * its own: no tokens are spent.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/claude-offers-real-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CDP_PORT (9437).
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	mkdirSync,
	mkdtempSync,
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
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9437);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const root = mkdtempSync(join(tmpdir(), 'vektora-offers-'));
const config = join(root, 'config');
const home = join(root, 'claude');
const project = join(root, 'project');
const results = [];

mkdirSync(config);
mkdirSync(project);
claudeHome(home, project);
for (const file of [
	'src/app/terminal/terminal.session.ts',
	'src/app/terminal/terminal.registry.ts',
	'docs/two words.md',
	'README.md',
]) {
	mkdirSync(join(project, file, '..'), { recursive: true });
	writeFileSync(join(project, file), 'x');
}
execFileSync('git', ['init', '-q'], { cwd: project });
writeFileSync(
	join(config, 'config.json'),
	JSON.stringify({
		agents: { integration: { cards: true, enabled: true } },
		window: { railOffered: true },
	}),
);

const api = await serveClaude(({ text }) => ({ text: `Said: ${text}` }));
const env = { ...process.env };

for (const name of Object.keys(env))
	if (/^VEKTORA_|^CLAUDE/u.test(name)) delete env[name];

Object.assign(env, claudeEnv(api.url, home));

const app = spawn(process.env.VEKTORA_EXE ?? '', [], {
	env: {
		...env,
		VEKTORA_CONFIG_DIR: config,
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-features=CalculateNativeWinOcclusion`,
	},
	stdio: 'ignore',
});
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

	const menu = page.locator('[data-claude-offers] [role="listbox"]');
	const offers = menu.getByRole('option');
	const chosen = menu.locator('[aria-selected="true"]');
	const box = async () =>
		(await written())
			.split('\n')
			.findLast((row) => /^❯(?:\s|$)/u.test(row))
			?.slice(2)
			.trimEnd() ?? '';
	const wipe = async () => {
		await page.keyboard.press('Escape');
		await sleep(200);
		for (let at = 0; at < 60; at++) await page.keyboard.press('Backspace');
		await until('the box is not empty', async () => (await box()) === '');
	};
	const written = () =>
		page.evaluate(() =>
			Object.values(globalThis.__vektoraTerminals()).join('\n'),
		);
	const until = async (what, isSo) => {
		for (let tries = 0; tries < 60; tries++) {
			if (await isSo()) return;
			await sleep(100);
		}
		throw new Error(what);
	};
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const check = async (name, run) => {
		try {
			await run();
			results.push({ name, ok: true });
		} catch (error) {
			await shot(`failed-${results.length}`);
			results.push({
				error: String(error).split('\n').slice(0, 4).join(' / '),
				name,
				ok: false,
				screen: (await written()).split('\n').slice(-26),
			});
		}
	};
	const type = async (text) => {
		await page.keyboard.type(text, { delay: 15 });
		await sleep(300);
		await page.keyboard.press('Enter');
	};

	await startTerminal(page);
	await sleep(2000);
	await page.locator('[data-pane]:visible .xterm-screen').last().click();
	await type(`cd "${project}"`);
	await sleep(500);
	await type('claude');
	await until('Claude did not start', async () =>
		/Claude Code v/u.test(await written()),
	);
	await sleep(2500);

	const write = (text) => page.keyboard.type(text, { delay: 20 });

	await check('the files are offered beside what is named', async () => {
		await write('look at @term');
		await menu.waitFor();
		await menu.getByText('terminal.session.ts').waitFor();
		await shot('1-files');

		const at = await menu.boundingBox();
		const screen = await page
			.locator('[data-pane]:visible .xterm-screen')
			.last()
			.boundingBox();

		if (at.x < screen.x + 20) throw new Error('it is not by the name');
		if (at.y < 0 || at.y + at.height > screen.y + screen.height)
			throw new Error('it does not fit');
	});

	await check('the keys go on being of Claude, and the menu follows', async () => {
		await page.keyboard.press('ArrowDown');
		await chosen.waitFor();

		const first = await chosen.textContent();

		await page.keyboard.press('ArrowDown');
		await until(
			'the chosen one is the same',
			async () => (await chosen.textContent()) !== first,
		);
	});

	await check('a press writes it, and sends nothing', async () => {
		await offers.filter({ hasText: 'terminal.registry.ts' }).click();
		await until('it was not written', async () =>
			/look at @src\/app\/terminal\/terminal\.registry\.ts/u.test(
				(await box()).replaceAll('\\', '/'),
			),
		);
		await sleep(600);
		if (api.turns.length > 0) throw new Error('something was sent');
		await wipe();
	});

	await check('the commands say what they do', async () => {
		await write('/mo');
		await menu.waitFor();
		await offers.filter({ hasText: '/model' }).first().waitFor();
		await shot('2-commands');
		await offers.filter({ hasText: '/model' }).first().click();
		await until('it was not written', async () =>
			/^\/model/u.test(await box()),
		);
		await wipe();
	});

	await check('Escape leaves the list, and what matches nothing has none', async () => {
		await write('@term');
		await menu.waitFor();
		await page.keyboard.press('Escape');
		await menu.waitFor({ state: 'hidden' });
		await wipe();
		await write('@zzzqqq');
		await sleep(900);
		if (await menu.isVisible()) throw new Error('it offers something');
		await wipe();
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
	api.close();
	await sleep(1000);
	rmSync(root, {
		force: true,
		maxRetries: 5,
		recursive: true,
		retryDelay: 300,
	});
}

console.log(JSON.stringify(results, null, 2));
process.exit(results.length > 0 && results.every(({ ok }) => ok) ? 0 : 1);
