#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what is dragged over
 * the app: from the file manager of the system and from the tree of files. Where it is
 * held lights up and says what will happen; an agent gets it as a mention and a terminal
 * as a path in quotes, never sent; the tabs open it; a folder of the tree takes a copy,
 * or has it moved after asking, and that is undone.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/drop-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { leaveSettings, showFiles, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const url = process.env.VEKTORA_URL ?? 'http://localhost:1420/';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};
const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

const open = async (look = {}) => {
	const context = await browser.newContext({
		reducedMotion: look.reducedMotion,
		viewport: { height: look.height ?? 780, width: look.width ?? 1280 },
	});

	await context.addInitScript(
		([theme, density, locale]) => {
			localStorage.setItem('ui.theme', theme);
			localStorage.setItem('ui.density', density);
			localStorage.setItem('ui.locale', locale);
		},
		[
			look.theme ?? 'dark',
			look.density ?? 'default',
			look.locale ?? 'en-US',
		],
	);

	const page = await context.newPage();

	page.setDefaultTimeout(5000);
	page.on('pageerror', (error) => problems.push(String(error)));
	page.on('console', (message) => {
		if (message.type() === 'error') problems.push(message.text());
	});
	await page.goto(url + (look.query ?? ''), { waitUntil: 'load' });
	await startTerminal(page);
	await page.locator('[data-pane]').first().waitFor();

	return page;
};
const typed = (page) =>
	page.evaluate(() => (globalThis.__vektoraTyped ?? []).join(''));
const shot = async (page, name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};
const quick = async (page, text) => {
	await page.keyboard.press('Control+Shift+K');
	await page.getByRole('combobox', { name: 'Search' }).fill(text);
	await page.locator('[role="option"]').first().waitFor();
	await page.keyboard.press('Enter');
};
/** Starts an agent of the preview, and waits for it to be ready. */
const startAgent = async (page) => {
	await quick(page, 'Settings: Harnesses');

	const settings = page.getByRole('dialog', { name: 'Settings' });

	await settings
		.getByLabel('New folder', { exact: true })
		.fill('~/harnesses');
	await settings.getByRole('button', { exact: true, name: 'Add' }).click();
	await settings
		.getByRole('button', { name: 'Remove ~/harnesses' })
		.waitFor();
	await leaveSettings(page);
	await quick(page, 'Start Incidents');
	await page
		.locator('[data-agent-bar][data-free]')
		.waitFor({ timeout: 9000 });
	await page.evaluate(() => {
		globalThis.__vektoraTyped = [];
	});
};
const drag = (page, given) =>
	page.evaluate((one) => globalThis.__vektoraDrop(one), given);
const middle = async (locator) => {
	const box = await locator.boundingBox();

	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const mark = (page) => page.locator('[data-drop]');
const row = (page, name) => page.getByRole('treeitem', { exact: true, name });
/** Takes something of the tree with the pointer, as a person does. */
const pull = async (page, from, to) => {
	const start = await middle(from);

	await page.mouse.move(start.x, start.y);
	await page.mouse.down();
	await page.mouse.move(start.x + 12, start.y + 4, { steps: 3 });
	await page.mouse.move(to.x, to.y, { steps: 8 });
};

const checks = {
	'a terminal gets the paths in quotes, and runs nothing': async (page) => {
		const at = await middle(page.locator('[data-pane]').first());

		await drag(page, { ...at, count: 2, type: 'over' });
		await mark(page).waitFor();
		expect(
			(await mark(page).getAttribute('data-drop')) === 'terminal',
			'it is not told that it is a terminal',
		);
		await page
			.getByText('Write the 2 paths here, without running them')
			.waitFor();
		await shot(page, 'terminal');
		await drag(page, {
			...at,
			paths: ['C:\\my docs\\$(calc).txt', 'C:\\a\\b.ts'],
			type: 'drop',
		});
		await page.waitForTimeout(200);

		const said = await typed(page);

		expect(
			said.includes("'C:\\my docs\\$(calc).txt' C:\\a\\b.ts "),
			`it wrote ${JSON.stringify(said)}`,
		);
		expect(!/[\r\n]/u.test(said), 'it was sent');
		expect((await mark(page).count()) === 0, 'the mark stayed');
	},
	'a name that is not what it looks like is not written': async (page) => {
		const at = await middle(page.locator('[data-pane]').first());

		await drag(page, {
			...at,
			paths: ['C:/a\u001b[31m.txt'],
			type: 'drop',
		});
		await page.getByText('characters that cannot be seen').waitFor();
		expect((await typed(page)) === '', 'it was written');
	},
	'an agent gets a mention, and nothing is sent': async (page) => {
		await startAgent(page);

		const at = await middle(page.locator('[data-pane]:visible').first());

		await drag(page, { ...at, count: 1, type: 'over' });
		await page
			.getByText(/^Add to the message of .*, without sending$/u)
			.waitFor();
		await shot(page, 'agent');
		await drag(page, {
			...at,
			paths: ['C:\\shots\\one two.png'],
			type: 'drop',
		});
		await page.waitForTimeout(200);

		const said = await typed(page);

		expect(said.includes('@"C:/shots/one two.png" '), `it wrote ${said}`);
		expect(!/[\r\n]/u.test(said), 'it was sent');
	},
	'with its message open, an agent gets a file with it': async (page) => {
		await startAgent(page);
		await page.getByRole('button', { name: 'Write a message' }).click();

		const at = await middle(page.locator('[data-pane]:visible').first());

		await drag(page, {
			...at,
			paths: ['C:/x/a.ts', 'C:/x/b.ts'],
			type: 'drop',
		});
		await page
			.getByRole('list', { name: 'What goes with the message' })
			.waitFor();
		await page.keyboard.type('Compare them');
		await shot(page, 'composer');
		expect((await typed(page)) === '', 'it reached the terminal');
	},
	'a field for an agent takes what is dragged and what is pasted': async (
		page,
	) => {
		await quick(page, 'Settings: Tasks');
		await page.getByRole('button', { name: 'Add task' }).first().click();

		const field = page.locator('textarea[data-takes-files]').first();

		await field.click();
		await page.keyboard.type('Look at');
		// the dialog has come to its place
		await page.waitForTimeout(500);

		const at = await middle(field);

		await drag(page, { ...at, count: 1, type: 'over' });
		expect(
			(await mark(page).getAttribute('data-drop')) === 'field',
			'the field does not offer to take it',
		);
		await page.getByText('Write its path here').waitFor();
		await shot(page, 'field');
		await drag(page, { ...at, paths: ['C:/x/a b.ts'], type: 'drop' });

		const said = async (wanted) => {
			for (let turn = 0; turn < 20; turn += 1) {
				if ((await field.inputValue()) === wanted) return;
				await page.waitForTimeout(100);
			}
			expect(false, `it says ${await field.inputValue()}`);
		};
		const dropped = String.raw`Look at "C:\x\a b.ts" `;

		await said(dropped);

		const paste = (copied) =>
			field.evaluate((one, files) => {
				globalThis.__vektoraCopied = files;

				const data = new DataTransfer();

				data.items.add(
					new File(['picture'], 'a.png', { type: 'image/png' }),
				);
				one.dispatchEvent(
					new ClipboardEvent('paste', {
						bubbles: true,
						cancelable: true,
						clipboardData: data,
					}),
				);
			}, copied);

		await paste(['C:/x/copied.pdf']);
		await said(String.raw`${dropped}C:\x\copied.pdf `);
		await page.keyboard.press('Control+Z');
		await said(dropped);
		await page.keyboard.press('Control+Z');
		await said('Look at');
		await page.keyboard.press('Control+Y');
		await said(dropped);
		// a picture that is in no file is kept as one
		await paste([]);
		await said(
			String.raw`${dropped}C:\Users\demo\AppData\Local\Temp\vektora\paste\paste-demo-7.png `,
		);
	},
	'the tabs open it': async (page) => {
		const at = await middle(page.getByRole('tab').first());
		const before = await page.getByRole('tab').count();

		await drag(page, { ...at, count: 1, type: 'over' });
		expect(
			(await mark(page).getAttribute('data-drop')) === 'open',
			'the tabs do not offer to open it',
		);
		await shot(page, 'tabs');
		await drag(page, { ...at, paths: ['C:/x/notes.md'], type: 'drop' });
		await page.waitForFunction(
			(count) =>
				document.querySelectorAll('[role="tab"]').length === count + 1,
			before,
		);
	},
	'a folder of the tree takes a copy, and asks before it replaces': async (
		page,
	) => {
		await showFiles(page);

		const at = await middle(row(page, 'docs'));

		await drag(page, { ...at, count: 1, type: 'over' });
		await page.getByText('Copy to docs').waitFor();
		await shot(page, 'folder');
		await drag(page, { ...at, paths: ['C:/x/new.md'], type: 'drop' });
		await row(page, 'new.md').waitFor();
		await drag(page, { ...at, paths: ['C:/x/guide.md'], type: 'drop' });
		await page.getByRole('alertdialog').waitFor();
		await shot(page, 'replace');
		await page.getByText('goes to the recycle bin').waitFor();
		await page.keyboard.press('Escape');
		await page.getByRole('alertdialog').waitFor({ state: 'detached' });
	},
	'inside the tree it moves after asking, and it is undone': async (page) => {
		await showFiles(page);
		await row(page, 'README.md').waitFor();
		await pull(
			page,
			row(page, 'README.md'),
			await middle(row(page, 'docs')),
		);
		await page.getByText('Move to docs').waitFor();
		await shot(page, 'move');
		await page.mouse.up();
		await page
			.getByRole('alertdialog')
			.getByRole('button', { name: 'Move' })
			.click();
		await page
			.locator('[data-path="~/projects/api/docs/README.md"]')
			.waitFor();
		expect(
			(await page
				.locator('[data-path="~/projects/api/README.md"]')
				.count()) === 0,
			'it is still where it was',
		);
		await page.getByRole('button', { name: 'Undo' }).click();
		await page.locator('[data-path="~/projects/api/README.md"]').waitFor();
	},
	'Escape calls it off, and a file cannot go where it is': async (page) => {
		await showFiles(page);
		await row(page, 'README.md').waitFor();
		await pull(
			page,
			row(page, 'README.md'),
			await middle(row(page, 'package.json')),
		);
		await page.waitForTimeout(100);
		expect((await mark(page).count()) === 0, 'its own folder is offered');
		await page.mouse.move(700, 400, { steps: 4 });
		await mark(page).waitFor();
		await page.keyboard.press('Escape');
		await mark(page).waitFor({ state: 'detached' });
		await page.mouse.up();
		await page.waitForTimeout(150);
		expect((await typed(page)) === '', 'it was written');
		expect(
			(await page.locator('[data-ghost]').count()) === 0,
			'its copy stayed',
		);
	},
	'from the tree to the terminal, with a click still a click': async (
		page,
	) => {
		await showFiles(page);
		await row(page, 'README.md').waitFor();
		await pull(
			page,
			row(page, 'README.md'),
			await middle(page.locator('[data-pane]').first()),
		);
		await page.mouse.up();
		await page.waitForTimeout(200);
		expect((await typed(page)).includes('README.md'), 'it was not written');

		const tabs = await page.getByRole('tab').count();

		await row(page, 'README.md').click();
		await page.waitForFunction(
			(count) => document.querySelectorAll('[role="tab"]').length > count,
			tabs,
		);
	},
	'light, in Spanish and with no motion': async (page) => {
		const at = await middle(page.locator('[data-pane]').first());

		await drag(page, { ...at, count: 1, type: 'over' });
		await page.getByText('Escribir su ruta aquí, sin ejecutar').waitFor();
		await shot(page, 'light');
	},
};
const looks = {
	'light, in Spanish and with no motion': {
		locale: 'es-CL',
		reducedMotion: 'reduce',
		theme: 'light',
	},
};

let count = 0;

for (const [name, run] of Object.entries(checks)) {
	const page = await open(looks[name]);

	count += 1;
	try {
		await run(page);
		results.push({ name, ok: true });
	} catch (error) {
		await shot(page, `failed-${count}`).catch(() => undefined);
		results.push({
			error: String(error).split('\n').slice(0, 4).join(' '),
			name,
			ok: false,
		});
	}
	await page.context().close();
}

await browser.close();
console.log(JSON.stringify({ problems, results }, null, 2));
process.exit(problems.length === 0 && results.every(({ ok }) => ok) ? 0 : 1);
