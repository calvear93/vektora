#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that the tree of
 * files is the one of the tab on show, and that it says where it is: with terminals in
 * different folders, a `cd`, a file, a draft, going up by the path, staying
 * at a folder and following again. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/files-follow-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { showFiles, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const url = process.env.VEKTORA_URL ?? 'http://localhost:1420';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];
const results = [];
const problems = [];

if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

try {
	const context = await browser.newContext({
		permissions: ['clipboard-read', 'clipboard-write'],
		viewport: { height: 780, width: 1280 },
	});
	const page = await context.newPage();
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
				error: String(error).split('\n').slice(0, 3).join(' '),
				name,
				ok: false,
			});
		}
	};
	const panel = page.locator('[data-view="files"]');
	const path = panel.getByRole('navigation', {
		name: 'Where these files are',
	});
	const item = (name) => panel.getByRole('treeitem', { exact: true, name });
	const at = async (folder) => {
		await page
			.waitForFunction(
				// the title is held apart while the pointer is on it
				(wanted) =>
					document
						.querySelector(
							'[data-view="files"] nav:is([title], [data-title])',
						)
						?.matches(
							`[title="${wanted}"], [data-title="${wanted}"]`,
						),
				folder,
				{ timeout: 4000 },
			)
			.catch(async () => {
				throw new Error(
					`it is at ${await path.getAttribute('title')}, not at ${folder}`,
				);
			});
	};
	const tell = async (command) => {
		await page.locator('.xterm').locator('visible=true').first().click();
		await page.keyboard.type(command);
		await page.keyboard.press('Enter');
		await page.mouse.move(900, 740);
	};
	/** Goes to a tab, and leaves it: the card of a tab opens over the files. */
	const goTo = async (index) => {
		await page.getByRole('tab').nth(index).click();
		await page.mouse.move(900, 740);
	};

	page.setDefaultTimeout(6000);
	page.on('pageerror', (error) => problems.push(String(error)));
	page.on('console', (message) => {
		if (message.type() === 'error') problems.push(message.text());
	});
	await page.goto(url, { waitUntil: 'load' });
	await startTerminal(page);
	await showFiles(page);

	await check(
		'it is at the folder of the terminal, and says so',
		async () => {
			await at('~/projects/api');
			await item('src').waitFor();
			await shot('1-terminal');
		},
	);

	await check('a cd takes it along', async () => {
		await tell('cd ~/projects/api/src/clinic');
		await at('~/projects/api/src/clinic');
		await item('Visit.cls').waitFor();
		expect((await item('package.json').count()) === 0, 'others are left');
		await shot('2-cd');
	});

	await check(
		'each tab has its own, there at once on the way back',
		async () => {
			await page.keyboard.press('Control+Shift+T');
			await page.getByRole('tab').nth(1).waitFor();
			await at('~/projects/api');
			await item('docs').click();
			await item('status.html').waitFor();
			await goTo(0);
			await at('~/projects/api/src/clinic');
			await item('Visit.cls').waitFor();

			// on every frame, the files are the ones of the path
			const mixed = await page.evaluate(async () => {
				const bad = [];
				let isOver = false;
				const look = () => {
					const where = document
						.querySelector('[data-view="files"] nav[title]')
						.getAttribute('title');

					for (const row of document.querySelectorAll(
						'[data-view="files"] [data-path]',
					))
						if (!row.dataset.path.startsWith(`${where}/`))
							bad.push(`${row.dataset.path} under ${where}`);
					if (!isOver) requestAnimationFrame(look);
				};

				look();
				for (const index of [1, 0, 1]) {
					document.querySelectorAll('[role="tab"]')[index].click();
					await new Promise((done) => setTimeout(done, 150));
				}
				isOver = true;

				return bad;
			});

			expect(mixed.length === 0, mixed[0]);
			// what was open in it is still open
			await item('status.html').waitFor();
		},
	);

	await check(
		'the file on show is seen in it, its folders open',
		async () => {
			await page.keyboard.press('Control+P');
			await page.getByRole('combobox', { name: 'Search' }).fill('health');
			await page.getByRole('option', { name: /health\.ts/u }).waitFor();
			await page.keyboard.press('Enter');
			await item('health.ts').waitFor();
			await at('~/projects/api');
			await page.waitForFunction(
				() =>
					document
						.querySelector('[data-path$="health.ts"]')
						?.getAttribute('aria-selected') === 'true',
			);

			const [row, tree] = await Promise.all([
				item('health.ts').boundingBox(),
				panel.getByRole('tree').boundingBox(),
			]);

			expect(
				row.y >= tree.y && row.y + row.height <= tree.y + tree.height,
				'it is out of sight',
			);
			await shot('3-file');
		},
	);

	await check('a step of the path goes up, and it stays there', async () => {
		await goTo(0);
		await at('~/projects/api/src/clinic');
		// all of it fits: each step is there
		await path.getByRole('button', { exact: true, name: 'src' }).click();
		await at('~/projects/api/src');
		await panel.getByText('Kept at src').waitFor();
		await item('clinic').waitFor();
		await shot('4-kept');
		await goTo(1);
		await at('~/projects/api/src');
		await panel.getByRole('button', { name: 'Follow the tab' }).click();
		await at('~/projects/api');
		expect(
			(await panel.getByText('Kept at').count()) === 0,
			'it says kept',
		);
	});

	await check(
		'it can start at the repository, and is remembered',
		async () => {
			await goTo(0);
			await at('~/projects/api/src/clinic');
			await panel.getByRole('button', { name: 'More options' }).click();
			await page
				.getByRole('menuitemcheckbox', {
					name: 'Start at the repository',
				})
				.click();
			await at('~/projects/api');
			expect(
				(await page.evaluate(() =>
					localStorage.getItem('vektora.files-repository'),
				)) === 'true',
				'it is not remembered',
			);
			await panel.getByRole('button', { name: 'More options' }).click();
			await page
				.getByRole('menuitemcheckbox', {
					name: 'Start at the repository',
				})
				.click();
			await at('~/projects/api/src/clinic');
		},
	);

	await check(
		'a draft goes with the terminal it was written from',
		async () => {
			await page
				.getByRole('button', { name: 'Search or run a command' })
				.click();
			await page
				.getByRole('combobox', { name: 'Search' })
				.fill('new request');
			await page.keyboard.press('Enter');
			await page.getByRole('tab').nth(3).waitFor();
			await page.waitForTimeout(300);
			await at('~/projects/api/src/clinic');
			await item('Visit.cls').waitFor();
			await shot('5-draft');
		},
	);

	await check('a path that does not fit leaves its middle out', async () => {
		await goTo(0);

		const handle = await page
			.locator('aside[data-side="left"]')
			.getByRole('separator')
			.boundingBox();

		await page.mouse.move(handle.x + handle.width / 2, 600);
		await page.mouse.down();
		await page.mouse.move(handle.x - 40, 600, { steps: 4 });
		await page.mouse.move(handle.x - 90, 600, { steps: 4 });
		await page.mouse.up();
		await page.waitForTimeout(400);

		const more = path.getByRole('button', { name: 'The rest of the path' });

		await more.waitFor();
		await path
			.getByRole('button', { exact: true, name: 'src' })
			.waitFor();
		await shot('6-narrow');
		await more.click();
		await page.getByRole('menuitem', { name: 'projects' }).waitFor();
		await page.keyboard.press('Escape');
		expect(
			await path.evaluate((one) => one.scrollWidth <= one.clientWidth),
			'it still does not fit',
		);
		// with little room it is among the options
		await panel.getByRole('button', { name: 'More options' }).click();
		await page.getByRole('menuitem', { name: 'Copy path' }).click();
		expect(
			(await page.evaluate(() => navigator.clipboard.readText())) ===
				'~/projects/api/src/clinic',
			'the path was not copied',
		);
	});
	await context.close();
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exitCode = failed.length + problems.length > 0 ? 1 : 0;
