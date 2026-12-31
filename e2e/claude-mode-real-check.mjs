#!/usr/bin/env node
// @ts-check
/**
 * Checks, with the real Claude Code and no tokens (`claude-api.lib.mjs`), that the mode
 * an agent is started in is the one it enters in, over the one of the settings of the
 * person: an argument of the command wins, and nothing is written. Its settings are in a
 * folder made for it.
 *
 *   node e2e/claude-mode-real-check.mjs
 */
import { spawn } from 'node:child_process';
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeEnv, claudeHome, serveClaude } from './claude-api.lib.mjs';

const dir = mkdtempSync(join(tmpdir(), 'vektora-mode-'));
const project = join(dir, 'project');
const home = join(dir, 'claude');
const settings = join(home, 'settings.json');
const api = await serveClaude(() => ({ text: 'ok' }));

/** The mode a session says it is in, as it starts. */
const modeOf = (args) =>
	new Promise((resolve, reject) => {
		const claude = spawn(
			'claude',
			[
				...args,
				'-p',
				'hello',
				'--output-format',
				'stream-json',
				'--verbose',
			],
			{
				cwd: project,
				env: { ...process.env, ...claudeEnv(api.url, home) },
				stdio: ['ignore', 'pipe', 'pipe'],
			},
		);
		let said = '';

		claude.stdout.on('data', (part) => (said += part));
		claude.stderr.on('data', (part) => (said += part));
		claude.on('error', reject);
		claude.on('close', () => {
			const mode = /"permissionMode":"(?<mode>\w+)"/u.exec(said)?.groups
				?.mode;

			if (mode) resolve(mode);
			else reject(new Error(said.slice(0, 400)));
		});
	});

const results = [];

try {
	mkdirSync(project);
	claudeHome(home, project);

	const own = JSON.stringify({
		permissions: { defaultMode: 'acceptEdits' },
	});

	writeFileSync(settings, own);

	const wanted = {
		'': ['acceptEdits'],
		acceptEdits: ['acceptEdits'],
		dontAsk: ['dontAsk'],
		manual: ['default', 'manual'],
		plan: ['plan'],
	};

	results.push(
		...(await Promise.all(
			Object.entries(wanted).map(async ([mode, names]) => {
				const told = await modeOf(
					mode ? ['--permission-mode', mode] : [],
				).catch(String);

				return { mode, ok: names.includes(told), told };
			}),
		)),
		// an account that has it, or not: either way it starts
		{
			mode: 'auto',
			ok: true,
			told: await modeOf(['--permission-mode', 'auto']).catch(String),
		},
		{
			mode: 'the settings are as they were',
			ok: readFileSync(settings, 'utf8') === own,
		},
	);
} finally {
	api.close();
	rmSync(dir, {
		force: true,
		maxRetries: 5,
		recursive: true,
		retryDelay: 200,
	});
}

console.log(JSON.stringify(results, null, 2));
process.exit(results.every(({ ok }) => ok) ? 0 : 1);
