#!/usr/bin/env node
/**
 * Checks, in the real app with the real Claude Code, that the conversations it offers to
 * go on with (`/resume`) are searched, filtered and chosen in a card over the terminal.
 * Claude talks to a server of this check and has a folder of settings of its own: no
 * tokens are spent, and the conversations of the person are not seen.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/claude-resume-real-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CDP_PORT (9417).
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	utimesSync,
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
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9417);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const root = mkdtempSync(join(tmpdir(), 'vektora-resume-'));
const config = join(root, 'config');
const home = join(root, 'claude');
const project = join(root, 'project');
const results = [];

mkdirSync(config);
mkdirSync(project);
claudeHome(home, project);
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

const SAID = [
	'fix the path of the explorer',
	'one button to apply all',
	'order the harnesses',
	'why is fetch slow',
	'group the tabs',
	'a larger zoom',
	'no bar in the notices',
	'sixty frames',
	'copy from a plan',
	'the list of resume',
	'another icon',
];

for (let at = 0; at < SAID.length; at += 4)
	await Promise.all(
		SAID.slice(at, at + 4).map(
			(text) =>
				new Promise((done) => {
					spawn('claude', ['-p', text], {
						cwd: project,
						env,
						stdio: 'ignore',
					}).on('close', done);
				}),
		),
	);

// one that was not started from a terminal is not offered: they are told to be
let age = 0;

for (const folder of readdirSync(join(home, 'projects')))
	for (const name of readdirSync(join(home, 'projects', folder))) {
		if (!name.endsWith('.jsonl')) continue;

		const file = join(home, 'projects', folder, name);
		const when = Date.now() / 1000 - 3600 * 7 * age++;

		writeFileSync(
			file,
			readFileSync(file, 'utf8')
				.replaceAll('"entrypoint":"sdk-cli"', '"entrypoint":"cli"')
				.replaceAll('"promptSource":"sdk"', '"promptSource":"typed"'),
		);
		utimesSync(file, when, when);
	}

const app = spawn(process.env.VEKTORA_EXE ?? '', [], {
	env: {
		...env,
		VEKTORA_CONFIG_DIR: config,
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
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

	const card = page.locator('[data-kind="resume"]');
	const rows = card.getByRole('option');
	const field = card.getByRole('combobox');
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

	await check('its list comes in a card, with the keyboard in it', async () => {
		await type('/resume');
		await card.waitFor();
		await until('the keyboard is not in it', () =>
			field.evaluate((input) => input === document.activeElement),
		);
		if ((await rows.count()) < 3) throw new Error('there are few');
		await card.getByText('11 conversations').waitFor();
		await shot('1-list');
	});

	await check('the ones that do not fit are brought', async () => {
		const first = await rows.first().textContent();

		await card.getByRole('button', { name: /more$/u }).last().click();
		await until(
			'they are the same',
			async () => (await rows.first().textContent()) !== first,
		);
		await shot('2-more');
	});

	await check('the ones of every project say their folder', async () => {
		const every = card.getByRole('button', { name: 'All projects' });

		await every.click();
		await rows.first().getByText('vektora-resume').waitFor();
		await until(
			'it is not pressed',
			async () => (await every.getAttribute('aria-pressed')) === 'true',
		);
		await shot('3-everywhere');
		await every.click();
		await until(
			'it is still pressed',
			async () => (await every.getAttribute('aria-pressed')) === 'false',
		);
	});

	await check('they are searched, and what is written corrected', async () => {
		await field.click();
		await page.keyboard.type('zebra', { delay: 40 });
		await card.getByText(/^Nothing matches/u).waitFor();
		await field.fill('');
		await until('they did not come back', async () => (await rows.count()) > 3);
		await page.keyboard.type('the ', { delay: 40 });
		await until('it is not searched', async () =>
			/⌕ the/u.test(await written()),
		);
		await shot('4-search');
	});

	await check('Escape leaves it, and the terminal has the keyboard', async () => {
		await page.keyboard.press('Escape');
		await card.waitFor({ state: 'detached' });
		await until('it does not have it', () =>
			page.evaluate(() =>
				Boolean(document.activeElement?.closest('[data-pane]')),
			),
		);
	});

	await check('the one that is chosen is the one gone on with', async () => {
		await type('/resume');
		await card.waitFor();
		await sleep(500);
		await rows.nth(3).waitFor();

		const name = await rows.nth(3).locator('b').textContent();

		await rows.nth(3).click();
		await card.waitFor({ state: 'detached' });
		await until(`it is not «${name}»`, async () =>
			(await written()).includes(`Said: ${name}`),
		);
		await shot('5-resumed');
	});

	await check('from the shell too, with the keyboard alone', async () => {
		await page.keyboard.press('Control+c');
		await sleep(200);
		await page.keyboard.press('Control+c');
		await sleep(2000);
		await type('claude --resume');
		await card.waitFor({ timeout: 15_000 });
		await sleep(500);
		await field.fill('fetch');
		await until('it is not found', async () => (await rows.count()) === 1);
		await page.keyboard.press('Enter');
		await until('it is not gone on with', async () =>
			(await written()).includes('Said: why is fetch slow'),
		);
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
