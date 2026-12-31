#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), how the folders are
 * gone through: back, on, up and home, with the buttons, the keys and the mouse; opening
 * and closing every folder at once; and that no button is cut however narrow the bar is.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/files-nav-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];
const check = async (name, run) => {
	try {
		results.push({ name, ok: true, ...(await run()) });
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 4).join(' '),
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
const context = await browser.newContext({
	viewport: { height: 820, width: 1360 },
});
const page = await context.newPage();

page.setDefaultTimeout(5000);
page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
await page.goto(process.env.VEKTORA_URL ?? 'http://localhost:1420/', {
	waitUntil: 'load',
});
await page
	.getByRole('button', { name: /^New terminal/u })
	.first()
	.click();
await page.getByRole('tab').first().waitFor();
if (!(await page.getByRole('tree').isVisible()))
	await page.keyboard.press('Control+Shift+E');

const panel = page.getByRole('region', { name: 'Files' }).last();
const button = (name) => panel.getByRole('button', { exact: true, name });
const item = (name) =>
	page.getByRole('tree').getByRole('treeitem', { exact: true, name });
const isAt = (name) =>
	panel.getByRole('heading', { exact: true, name }).waitFor();
const choose = async (row, name) => {
	await item(row).click({ button: 'right' });
	await page.getByRole('menuitem', { exact: true, name }).click();
};
const shot = async (name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};
const rows = () => page.getByRole('tree').getByRole('treeitem').count();

try {
	await item('README.md').waitFor();

	await check('a folder is gone into, and back and on', async () => {
		await isAt('api');
		expect(await button('Back').isDisabled(), 'there is nothing before');
		await choose('src', 'Go into the folder');
		await isAt('src');
		await item('clinic').waitFor();
		await choose('clinic', 'Go into the folder');
		await isAt('clinic');
		await shot('1-into');
		await button('Back').click();
		await isAt('src');
		await button('Back').click();
		await isAt('api');
		expect(
			!(await button('Follow the tab').isVisible()),
			'it is where the tab is, and does not follow it',
		);
		await button('Forward').click();
		await isAt('src');
	});
	await check('up, and home to the tab again', async () => {
		await button('Up one folder').click();
		await isAt('api');
		await button('Up one folder').click();
		await isAt('projects');
		await button('Folder of the tab').click();
		await isAt('api');
		expect(
			!(await button('Follow the tab').isVisible()),
			'it does not follow the tab',
		);
	});
	await check('the keys and the mouse go through them too', async () => {
		await item('README.md').focus();
		await page.keyboard.press('Alt+ArrowLeft');
		await isAt('projects');
		await button('Folder of the tab').focus();
		await page.keyboard.press('Alt+ArrowRight');
		await isAt('api');
		await panel.evaluate((node) =>
			node.dispatchEvent(
				new MouseEvent('mouseup', { bubbles: true, button: 3 }),
			),
		);
		await isAt('projects');
		await button('Folder of the tab').click();
		await isAt('api');
	});
	await check('other places are offered', async () => {
		await button('Folder of the tab').click({ button: 'right' });
		for (const name of [
			'Root of the repository',
			'Home folder',
			'Desktop',
			'~/projects',
		])
			await page.getByRole('menuitem', { exact: true, name }).waitFor();
		await shot('2-places');
		await page.keyboard.press('Escape');
	});
	await check('every folder is opened at once, and closed', async () => {
		if (await button('Collapse all').isVisible())
			await button('Collapse all').click();

		const closed = await rows();

		await button('Expand all').click();
		await item('Visit.cls').waitFor();
		await item('guide.md').waitFor();
		await shot('3-expanded');
		await button('Collapse all').click();
		await item('Visit.cls').waitFor({ state: 'detached' });
		expect((await rows()) === closed, 'some are still open');
	});
	await check('a folder opens and closes only what it holds', async () => {
		await choose('src', 'Expand all in here');
		await item('Visit.cls').waitFor();
		expect((await item('guide.md').count()) === 0, 'docs was opened too');
		await choose('src', 'Collapse all in here');
		await item('Visit.cls').waitFor({ state: 'detached' });
	});
	await check(
		'a folder opens in the file manager of the system',
		async () => {
			await button('Open in Windows Explorer').click();
			await item('README.md').click({ button: 'right' });
			await page
				.getByRole('menuitem', { name: 'Show in Windows Explorer' })
				.click();
			expect(
				(await page.evaluate(() =>
					globalThis.__vektoraRevealed.join(),
				)) === '~/projects/api,~/projects/api/README.md',
				await page.evaluate(() => globalThis.__vektoraRevealed.join()),
			);
		},
	);
	await check(
		'nothing is cut, and what does not fit is in the menu',
		async () => {
			const names = [
				'New file',
				'New folder',
				'Expand all',
				'Open in Windows Explorer',
				'Refresh',
				'Open a terminal here',
				'Keep this folder',
				'Copy path',
			];
			const seen = [];

			for (const width of [180, 240, 300, 520]) {
				await panel.evaluate((node, wide) => {
					// over everything: its bar may be narrower
					node.style.cssText = `position:fixed;inset:40px auto 60px 65px;block-size:600px;inline-size:${wide}px;z-index:9;background:Canvas`;
				}, width);
				await page.waitForTimeout(150);

				const cut = await panel
					.locator('header')
					.evaluate((head) => head.scrollWidth - head.clientWidth);
				const out = await Promise.all(
					names.map((name) => button(name).isVisible()),
				);

				expect(cut <= 0, `at ${width} px, ${cut} px are cut`);
				await button('More options').click();
				await page
					.getByRole('menu')
					.getByText('Show hidden files')
					.waitFor();
				for (const [at, name] of names.entries())
					expect(
						(await page
							.getByRole('menu')
							.getByText(name, { exact: true })
							.isVisible()) !== out[at],
						`at ${width} px, ${name} is ${out[at] ? 'in both places' : 'in none'}: ${out.join()}`,
					);
				await page.keyboard.press('Escape');
				await page.getByRole('menu').waitFor({ state: 'detached' });
				await shot(`4-width-${width}`);
				seen.push(out.filter(Boolean).length);
			}
			expect(seen.at(-1) === names.length, 'with room, all are out');

			return { seen };
		},
	);
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok).length;

console.log(JSON.stringify({ failed, problems, results }, null, 2));
process.exit(failed + problems.length > 0 ? 1 : 0);
