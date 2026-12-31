// Measures the memory of a build of the app as terminals are added: starts it, opens
// tabs up to each count, lets it settle and reads its own meter (private working set,
// the app apart from what runs in the terminals).
//
//   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/memory-terminals.mjs <vektora.exe>
//       [--counts 1,3,6] [--renderer webgl|dom] [--settle 12]
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE ?? 'playwright-core');

const PORT = 9334;
const [exe, ...rest] = process.argv.slice(2);
const option = (name, fallback) => {
	const at = rest.indexOf(`--${name}`);

	return at === -1 ? fallback : rest[at + 1];
};
const counts = option('counts', '1,3,6').split(',').map(Number);
const renderer = option('renderer', 'webgl');
const settle = Number(option('settle', '12')) * 1000;
const sleep = (time) => new Promise((resolve) => setTimeout(resolve, time));

const configDir = mkdtempSync(path.join(tmpdir(), 'vektora-memory-'));

writeFileSync(
	path.join(configDir, 'config.json'),
	JSON.stringify({ terminal: { renderer } }),
);

const app = spawn(exe, [], {
	env: {
		...process.env,
		WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
		// the theme of the app is written in the folder of Claude: not in the one of the person
		CLAUDE_CONFIG_DIR: path.join(configDir, 'claude'),
		VEKTORA_CONFIG_DIR: configDir,
	},
	stdio: 'ignore',
});
const results = [];

try {
	let browser;

	for (let attempt = 0; attempt < 40 && !browser; attempt++) {
		await sleep(500);
		browser = await chromium
			.connectOverCDP(`http://127.0.0.1:${PORT}`)
			.catch(() => undefined);
	}

	if (!browser) throw new Error('the app did not open');

	const page = browser.contexts()[0].pages()[0];
	const tabs = page.getByRole('tab');

	await tabs.first().waitFor();

	for (const count of counts) {
		while ((await tabs.count()) < count) {
			await page
				.getByRole('button', { exact: true, name: 'New tab' })
				.click();
			await sleep(800);
		}

		await sleep(settle);

		// the meter is read every few seconds: what it shows is at most that old
		const meter = await page.locator('footer').innerText();
		const megabytes = (label) =>
			Number(new RegExp(`${label} ([\\d.,]+) MB`, 'u').exec(meter)?.[1]);

		results.push({
			appMb: megabytes('App'),
			renderer,
			sessionsMb: megabytes('Sessions'),
			terminals: await tabs.count(),
		});
	}

	await browser.close();
} finally {
	spawnSync('taskkill', ['/pid', String(app.pid), '/t', '/f']);
	await sleep(1500);
	rmSync(configDir, { force: true, recursive: true });
}

console.log(JSON.stringify(results));
