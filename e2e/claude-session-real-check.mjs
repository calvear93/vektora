#!/usr/bin/env node
/**
 * Checks, in the real app with the real Claude Code, that what a route starts with reaches
 * Claude, and that changing the model or the reasoning of a session changes neither the
 * one beside it nor what Claude keeps for the next ones. Claude talks to a server of this
 * check and has a folder of settings of its own: no tokens are spent.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> VEKTORA_EXE=<path to vektora.exe> \
 *     node e2e/claude-session-real-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_CDP_PORT (9441).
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
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9441);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const root = mkdtempSync(join(tmpdir(), 'vektora-session-'));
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
		agents: {
			integration: { cards: true, enabled: true },
			starts: { [project]: { effort: 'low', model: 'sonnet' } },
		},
		window: { railOffered: true },
	}),
);

const api = await serveClaude(() => ({ text: 'Said.' }));

writeFileSync(
	join(home, 'settings.json'),
	JSON.stringify({
		env: { DISABLE_AUTOUPDATER: '1' },
		permissions: { allow: ['Bash'], defaultMode: 'default' },
	}),
);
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

	const bar = page.locator('[data-agent-bar]:visible');
	const session = bar.getByRole('button', { name: /^Session/u });
	/** What Claude keeps for every session. */
	const ofAll = () => {
		const { effortLevel, model, modelSettings } = JSON.parse(
			readFileSync(join(home, 'settings.json'), 'utf8'),
		);

		return JSON.stringify({ effortLevel, model, modelSettings });
	};
	/** What the last thing asked was asked with. */
	const asks = async (text, wanted) => {
		await page.locator('[data-pane]:visible .xterm-screen').last().click();
		await type(text);
		await until(`${text} was not asked`, () =>
			api.turns.some((turn) => turn.text.includes(text)),
		);

		const { effort, model } = api.turns.find((turn) =>
			turn.text.includes(text),
		);

		if (!model.includes(wanted.model) || effort !== wanted.effort)
			throw new Error(`it runs with ${model}, ${effort}`);
	};
	const choose = async (group, name) => {
		await page
			.getByRole('group', { name: group })
			.getByRole('button', { exact: true, name })
			.click();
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

	const openClaude = async () => {
		await page.getByRole('tab').last().click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Open Claude here' }).click();
		await bar.waitFor({ timeout: 15_000 });
		await until('Claude did not start', async () =>
			/Claude Code v/u.test(await written()),
		);
		await page
			.locator('[data-agent-bar][data-free]:visible')
			.waitFor({ timeout: 15_000 });
		await sleep(1500);
	};
	const inProject = async () => {
		await sleep(1500);
		await page.locator('[data-pane]:visible .xterm-screen').last().click();
		await type(`cd "${project}"`);
		await sleep(800);
	};

	await startTerminal(page);
	await inProject();
	await openClaude();

	const before = ofAll();

	await check('it starts with what is kept of its route', () =>
		asks('one from the first', { effort: 'low', model: 'sonnet' }),
	);

	await page.keyboard.press('Control+Shift+T');
	await inProject();
	await openClaude();

	await check('a model is changed for one session', async () => {
		await asks('one from the second', { effort: 'low', model: 'sonnet' });
		await page
			.locator('[data-agent-bar][data-free]:visible')
			.waitFor({ timeout: 15_000 });
		await session.click();
		await shot('01-bar');
		await choose('Model', 'Opus');
		await sleep(600);
		await shot('02-list');
		// with something said already, it asks whether to read it all again
		await until('it was not changed', async () => {
			const screen = await written();
			const yes = page.getByRole('button', { name: /Yes, switch/u });

			if (await yes.isVisible()) await yes.click();

			return /Set model to Opus[^\n]*for this/u.test(screen);
		});
		await shot('03-changed');
		if (ofAll() !== before)
			throw new Error(`Claude keeps ${ofAll()}, and it was ${before}`);
	});

	await check('and its reasoning too, the highest among them', async () => {
		for (const [name, value] of [
			['High', 'high'],
			['Maximum', 'max'],
		]) {
			await page
				.locator('[data-agent-bar][data-free]:visible')
				.waitFor({ timeout: 15_000 });
			await page.keyboard.press('Escape');
			await session.click();
			await choose('Reasoning', name);
			await until(`${value} was not set`, async () =>
				new RegExp(`Set effort level to ${value}`, 'u').test(
					await written(),
				),
			);
			await sleep(500);
		}
		await shot('04-reasoning');
		await page.keyboard.press('Escape');
		if (ofAll() !== before)
			throw new Error(`Claude keeps ${ofAll()}, and it was ${before}`);
		await asks('two from the second', { effort: 'max', model: 'opus' });
	});

	await check('the one beside it goes on as it was', async () => {
		await page.getByRole('tab').first().click();
		await sleep(500);
		await asks('two from the first', { effort: 'low', model: 'sonnet' });
	});

	await check('what was being written is still there after it', async () => {
		await sleep(1500);
		await page.keyboard.type('half a thought', { delay: 15 });
		await session.click();
		await choose('Reasoning', 'Medium');
		await until('it was not set', async () =>
			/Set effort level to medium/u.test(await written()),
		);
		await sleep(1500);
		await shot('05-draft');
		if (!/❯\s*half a thought/u.test(await written()))
			throw new Error('it is gone');
		if (api.turns.some(({ text }) => text.includes('half a thought')))
			throw new Error('it was sent');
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
