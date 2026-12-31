import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require(
	process.env.PLAYWRIGHT_CORE ??
		join(
			process.env.USERPROFILE ?? process.env.HOME ?? '',
			'.claude/skills/playwright/node_modules/playwright-core',
		),
);

/**
 * What every check of the preview does: a browser, a page that keeps what goes wrong in
 * it, and a report. It ends with an error when something failed.
 *
 * @param {(tools: {
 *   check: (name: string, run: () => Promise<void>) => Promise<void>,
 *   expect: (condition: unknown, message: string) => void,
 *   page: import('playwright-core').Page,
 *   shot: (name: string) => Promise<void>,
 * }) => Promise<void>} run - the checks
 * @param {{
 *   context?: import('playwright-core').BrowserContextOptions,
 *   path?: string,
 *   storage?: Record<string, string>,
 * }} options - the address after the host, and what the page finds kept
 */
export const checks = async (run, { context, path = '/', storage } = {}) => {
	const args = process.argv.slice(2);
	const flag = args.indexOf('--shots');
	const shots = flag === -1 ? null : args[flag + 1];
	const given = args.find(
		(arg, at) => arg.startsWith('http') && at !== flag + 1,
	);
	const host = process.env.VEKTORA_URL ?? given ?? 'http://localhost:1420';
	const results = [];
	const problems = [];

	if (shots) mkdirSync(shots, { recursive: true });

	const browser = await chromium.launch({
		channel: process.env.PW_CHANNEL ?? 'msedge',
		headless: true,
	});

	try {
		const opened = await browser.newContext({
			permissions: ['clipboard-read', 'clipboard-write'],
			viewport: { height: 860, width: 1440 },
			...context,
		});

		await opened.addInitScript((kept) => {
			for (const [key, value] of Object.entries(kept))
				if (localStorage.getItem(key) === null)
					localStorage.setItem(key, value);
		}, storage ?? {});

		const page = await opened.newPage();
		const shot = async (name) => {
			if (shots)
				await page.screenshot({ path: join(shots, `${name}.png`) });
		};

		page.setDefaultTimeout(5000);
		page.on('pageerror', (error) => problems.push(String(error)));
		page.on('console', (message) => {
			if (message.type() === 'error') problems.push(message.text());
		});
		await page.goto(new URL(path, host).href);
		await run({
			check: async (name, act) => {
				try {
					await act();
					results.push({ name, ok: true });
				} catch (error) {
					results.push({
						error: String(error).slice(0, 700),
						name,
						ok: false,
					});
					await shot(`failed-${results.length}`);
				}
			},
			expect: (condition, message) => {
				if (!condition) throw new Error(message);
			},
			page,
			shot,
		});
	} finally {
		await browser.close();
	}

	console.log(JSON.stringify({ problems, results }, null, '\t'));
	if (problems.length > 0 || results.some(({ ok }) => !ok))
		process.exitCode = 1;
};
