#!/usr/bin/env node
/**
 * Draws the pictures of the README and of the guide: `hero.png` from `hero.svg`, and the app
 * in light and dark, on the imitated core, so none of them shows anything of a person.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node docs/assets/render.mjs [hero] [plan] …
 *
 * The ones of the app need the dev server (`bun run dev`). With no names it draws them all.
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
	goToSetting,
	quickOpen,
	startAgent,
	startTerminal,
} from '../../e2e/start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const folder = import.meta.dirname;
const url = process.env.VEKTORA_URL ?? 'http://localhost:1420';

const PLAN = `# Read one user

The list of users has no way to one of them. **Two files** change, and nothing of what is there breaks.

1. Add \`GET /users/:id\` beside the list.
2. Answer 404 when there is no such user.
3. Cover both with a test.

\`\`\`ts
{ path: '/users/:id', handler: readUser }
\`\`\`

| Asked | Answer |
| --- | --- |
| \`/users/7\` | the user |
| \`/users/none\` | 404 |
`;

/** Closes the bar at the right, that has nothing to show there. */
const closeSide = (page) =>
	page.getByRole('button', { exact: true, name: 'Right bar' }).click();

const QUESTION = {
	header: 'Storage',
	multiSelect: false,
	options: [
		{
			description: 'It keeps its zeros and its dash, as people write it.',
			label: 'As text',
		},
		{
			description: 'Smaller, and it has to be drawn again to be read.',
			label: 'As a number',
		},
		{
			description: 'One column for the search and one to show.',
			label: 'Both',
		},
	],
	question: 'How is the identifier of a customer stored?',
};

/** Opens the box of an agent with what Claude asks. */
const claudeAsks = async (page, tool, input) => {
	await startAgent(page);
	await page.evaluate((asked) => globalThis.__vektoraClaudeAsks(asked), {
		input,
		tool,
	});
};

/** Writes lines at the prompt of the first terminal. */
const run = async (page, ...lines) => {
	await startTerminal(page);
	await page.locator('.xterm-screen').first().click();
	for (const line of lines) {
		await page.keyboard.type(line);
		await page.keyboard.press('Enter');
		await page.waitForTimeout(250);
	}
};

/** Where a text of the first terminal is on the page. */
const placeOf = (page, text, letters = 3) =>
	page.evaluate(
		({ after, wanted }) => {
			const lines = Object.values(
				globalThis.__vektoraTerminals(),
			)[0].split('\n');
			const row = lines.findLastIndex((line) => line.includes(wanted));
			const box = document
				.querySelector('.xterm-screen')
				.getBoundingClientRect();
			const [rows] = globalThis.__vektoraRows();

			return {
				x: box.left + (lines[row].indexOf(wanted) + after) * 8,
				y: box.top + (row + 0.5) * (box.height / rows),
			};
		},
		{ after: letters, wanted: text },
	);

const files = (page, name) =>
	page.getByRole('tree').getByRole('treeitem', { name }).first();

/** The folder of the preview, with its `docs` open. */
const openDocs = async (page, file) => {
	await startTerminal(page);
	await page.keyboard.press('Control+Shift+E');
	await files(page, /^docs/u).click();
	await files(page, file).dblclick();
};

/**
 * What each picture shows, and how the app gets there. One that gives a place back is cut
 * to it; one that is `still` keeps the pointer where it left it.
 */
const SCENES = {
	agents: async (page) => {
		await startAgent(page);
		await quickOpen(page, 'Start Incidents');
		await page.getByRole('tab').nth(1).waitFor();
		await page.waitForTimeout(1500);
	},
	api: async (page) => {
		await startTerminal(page);
		await page.keyboard.press('Control+Shift+H');
		await page
			.getByRole('treeitem')
			.filter({ hasText: /My user/u })
			.dblclick();

		const client = page.locator('[data-api-client]');

		await client
			.getByRole('textbox', { exact: true, name: 'Address' })
			.click();
		await page.keyboard.press('Control+A');
		await page.keyboard.type('https://api.example.com/wards');
		await page.keyboard.press('Control+Enter');
		await page.getByRole('button', { name: 'Trust and send' }).click();
		await client.locator('[data-answer]').waitFor();
		await closeSide(page);
	},
	autocomplete: async (page) => {
		await run(page);
		await page.keyboard.type('git sw');
		await page.locator('[data-completions] [role="listbox"]').waitFor();
		await page.keyboard.press('Tab');
		await page
			.locator('[data-completions]')
			.getByText('feature/users')
			.first()
			.waitFor();
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('ArrowDown');

		return { height: 380, width: 900, x: 60, y: 44 };
	},
	connection: async (page) => {
		await page.keyboard.press('Control+Shift+X');
		await page.getByRole('button', { name: 'New connection' }).click();

		const form = page.getByRole('dialog').first();

		await form
			.getByLabel('Server', { exact: true })
			.fill('silent.example.com');
		await form.getByLabel('User', { exact: true }).fill('ana');
		await form.getByRole('textbox', { name: /^Database/u }).fill('shop');
		await form.getByRole('button', { name: 'Test the connection' }).click();
		await form
			.getByRole('heading', { name: 'did not answer in time' })
			.waitFor();
	},
	designer: async (page) => {
		await openDocs(page, 'ventas.vdbml');
		await page.getByRole('radio', { name: 'Preview' }).check();
		await closeSide(page);
		// the files leave their room to the diagram, which is fitted to it
		await page.keyboard.press('Control+Shift+E');
		await page.waitForTimeout(400);
		await page
			.getByRole('button', { name: 'Show all of it' })
			.first()
			.click();
	},
	export: async (page) => {
		const row = (name) => page.getByRole('treeitem', { name }).first();

		await page.keyboard.press('Control+Shift+X');
		await row(/^Shop localhost/u).click();
		await row(/^customers/u).click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Export to a file' }).click();
		await page
			.getByRole('dialog', { name: /^Export /u })
			.locator('pre')
			.filter({ hasText: 'id,name,city' })
			.waitFor();
	},
	flows: async (page) => {
		const panel = page.locator('[data-view="agents"]');
		const flow = page.locator('[data-flow]');

		await panel.getByRole('button', { name: 'Add a folder' }).click();
		await panel.getByText('Incidents', { exact: true }).waitFor();
		await page.getByRole('button', { exact: true, name: 'Flows' }).click();
		await page
			.getByRole('button', { name: /^Development with PR/u })
			.click();
		await flow.getByRole('button', { exact: true, name: 'Flow' }).click();
		await page.getByRole('menuitem', { name: 'Flow settings…' }).click();

		const dialog = page.getByRole('dialog', { name: 'Flow settings' });

		await dialog.getByLabel('Folder it works in').fill('C:/repo');
		await dialog.getByRole('button', { name: 'Save' }).click();
		await closeSide(page);
		await flow
			.getByLabel('Goal')
			.fill('Let people sign in with their passkey');
		await flow.getByRole('button', { exact: true, name: 'Start' }).click();
		// the first time around a test fails, and the flow goes back by itself
		await flow
			.getByText('Open the pull request?')
			.waitFor({ timeout: 40_000 });
	},
	history: async (page) => {
		await page.keyboard.press('Control+Shift+R');

		const board = page.getByRole('dialog', { name: 'Messages' });

		await board
			.getByRole('button', { name: /^Claude/u })
			.first()
			.click();
		await board.locator('[data-board-item]').first().waitFor();
	},
	markdown: async (page) => {
		await openDocs(page, 'guide.md');
		await page.getByRole('radio', { name: 'Split' }).check();
		await closeSide(page);
	},
	output: async (page) => {
		await run(page, 'files', 'table', 'fail', 'json');

		const { x, y } = await placeOf(page, '2 | Eva');

		await page.mouse.move(x + 6, y);
		await page.mouse.move(x, y);
		await page.locator('[data-output-corner]').waitFor();

		return { height: 440, isStill: true, width: 980, x: 60, y: 44 };
	},
	question: async (page) => {
		await claudeAsks(page, 'AskUserQuestion', { questions: [QUESTION] });
		await page.getByText('As a number').first().click();
	},
	search: async (page) => {
		await startTerminal(page);
		await page.keyboard.press('Control+Shift+K');
		await page.getByRole('combobox', { name: 'Search' }).fill('user');
		await page.locator('[role="option"]').nth(3).waitFor();
		await page.waitForTimeout(900);
	},
	settings: async (page) => {
		await startTerminal(page);
		await page.keyboard.press('Control+Comma');
		await goToSetting(page, 'terminal/output');
		await page.getByRole('switch', { name: /^Open the files/u }).click();
		await goToSetting(page, 'terminal/behavior');
		await page.getByRole('switch').first().click();
		await page
			.getByRole('button', { name: /changes? not applied/u })
			.click();
	},
	changes: async (page) => {
		await startTerminal(page);
		await page.keyboard.press('Control+Shift+G');
		await page
			.getByRole('button', { name: /routes\.ts/u })
			.first()
			.click();
		await page
			.locator('.cm-line', { hasText: '/sessions' })
			.last()
			.waitFor();
		await closeSide(page);
	},
	databases: async (page) => {
		const row = (name) => page.getByRole('treeitem', { name }).first();

		await page.keyboard.press('Control+Shift+X');
		await row(/^Shop localhost/u).click();
		await row(/^customers/u).click();
		await row(/^orders/u).dblclick();
		await page.getByRole('grid').waitFor();
		await closeSide(page);
	},
	plan: async (page) => {
		await startAgent(page);
		await page.evaluate(
			(plan) =>
				globalThis.__vektoraClaudeAsks({
					input: { plan },
					tool: 'ExitPlanMode',
				}),
			PLAN,
		);
		await page.getByRole('heading', { name: 'Read one user' }).waitFor();
	},
};

const wanted = process.argv.slice(2);
const isWanted = (name) => wanted.length === 0 || wanted.includes(name);
const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

if (isWanted('hero')) {
	const page = await browser.newPage({
		deviceScaleFactor: 2,
		viewport: { height: 420, width: 1200 },
	});

	await page.goto(pathToFileURL(join(folder, 'hero.svg')).href);
	await page.evaluate(() => document.fonts.ready);
	await page.waitForTimeout(300);
	await page.screenshot({
		omitBackground: true,
		path: join(folder, 'hero.png'),
	});
	await page.close();
}

/** How many windows are drawn at once. */
const AT_ONCE = 4;

/** A picture as WebP: a third of a PNG, and the browser itself writes it. */
const asWebp = async (page, png) => {
	const written = await page.evaluate(async (base64) => {
		const image = await createImageBitmap(
			await (await fetch(`data:image/png;base64,${base64}`)).blob(),
		);
		const canvas = new OffscreenCanvas(image.width, image.height);

		canvas.getContext('2d').drawImage(image, 0, 0);

		const blob = await canvas.convertToBlob({
			quality: 0.9,
			type: 'image/webp',
		});

		return new Uint8Array(await blob.arrayBuffer()).toBase64();
	}, png.toString('base64'));

	return Buffer.from(written, 'base64');
};

const draw = async ({ colorScheme, name }) => {
	const page = await browser.newPage({
		colorScheme,
		deviceScaleFactor: 1.5,
		locale: 'en-US',
		viewport: { height: 800, width: 1360 },
	});

	try {
		page.setDefaultTimeout(15_000);
		await page.goto(url, { waitUntil: 'load' });
		await page.getByRole('heading', { name: 'Vektora' }).waitFor();

		const { isStill = false, ...clip } = (await SCENES[name](page)) ?? {};

		// the notices of what was done on the way go away
		if (!isStill) await page.mouse.move(1240, 640);
		await page.waitForTimeout(1200);

		const png = await page.screenshot(clip.width ? { clip } : {});

		writeFileSync(
			join(folder, `${name}-${colorScheme}.webp`),
			await asWebp(page, png),
		);
	} catch (error) {
		process.exitCode = 1;
		console.error(
			`${name} ${colorScheme}: ${String(error).split('\n').slice(0, 4).join(' ')}`,
		);
	} finally {
		await page.close();
	}
};

const queue = Object.keys(SCENES)
	.filter(isWanted)
	.flatMap((name) =>
		['light', 'dark'].map((colorScheme) => ({ colorScheme, name })),
	);

await Promise.all(
	Array.from({ length: AT_ONCE }, async () => {
		for (let next = queue.shift(); next; next = queue.shift())
			await draw(next);
	}),
);

await browser.close();
