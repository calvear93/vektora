#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that every viewer is
 * drawn in the same bar, and what each brings to it: the pages, the index, the search and
 * the links of a PDF; the zoom of pictures, diagrams and documents; that nothing is
 * cut in a narrow window; and the colours of code: each part with its own, in the light
 * and in the dark, with the brackets by their depth and the guides of the indentation
 * when they are asked for. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/viewers-look-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { goToSetting, leaveSettings } from './start.lib.mjs';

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

/** A window of its own, with a terminal open, and what is done in it. */
const openWindow = async (options = {}) => {
	const context = await browser.newContext({
		viewport: { height: 820, width: 1360 },
		...options,
	});
	const page = await context.newPage();

	page.setDefaultTimeout(8000);
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
	page.on('console', (message) => {
		if (
			message.type() === 'error' &&
			!message.text().includes("'about:srcdoc'")
		)
			problems.push(`console: ${message.text()}`);
	});
	await page.goto(url, { waitUntil: 'load' });
	await page
		.getByRole('button', { name: /^New terminal/u })
		.first()
		.click();
	await page.locator('.xterm').waitFor();

	return {
		context,
		page,
		check: async (name, run) => {
			try {
				await run();
				results.push({ name, ok: true });
			} catch (error) {
				results.push({
					error: String(error).split('\n').slice(0, 6).join(' / '),
					name,
					ok: false,
				});
				if (shots)
					await page.screenshot({
						path: join(shots, `failed-${results.length}.png`),
					});
			}
		},
		open: async (name) => {
			await page.keyboard.press('Control+Shift+K');

			const field = page.getByRole('combobox').first();

			await field.fill(name);
			await page
				.getByRole('option', { name: new RegExp(name, 'u') })
				.first()
				.click();
			await page
				.locator('[data-viewer-bar]')
				.getByText(name, { exact: true })
				.waitFor();
		},
		shot: async (name) => {
			if (shots)
				await page.screenshot({ path: join(shots, `${name}.png`) });
		},
	};
};

const NAMES = [
	'guide.md',
	'visits.ipynb',
	'team.csv',
	'schema.dbml',
	'status.html',
	'figure.svg',
	'report.pdf',
	'routes.ts',
];

/** What of the bar is out of the window, or over something else of it. */
const cutInBar = (page) =>
	page.evaluate(() => {
		const bar = document.querySelector('[data-viewer-bar]');
		const own = bar.getBoundingClientRect();
		const boxes = [
			...bar.querySelectorAll('button, input[type=search], strong'),
			// a text of its own, among the tools
			...bar.querySelectorAll('[role=toolbar] > span:not(:has(button))'),
		]
			.map((item) => ({
				box: item.getBoundingClientRect(),
				name: item.getAttribute('aria-label') ?? item.textContent,
			}))
			.filter(({ box }) => box.width > 0);

		return boxes
			.filter(
				({ box }, at) =>
					box.right > own.right + 1 ||
					box.left < own.left - 1 ||
					box.top < own.top - 1 ||
					box.bottom > own.bottom + 1 ||
					boxes.some(
						({ box: other }, index) =>
							index > at &&
							box.left < other.right - 1 &&
							box.right > other.left + 1 &&
							box.top < other.bottom - 1 &&
							box.bottom > other.top + 1,
					),
			)
			.map(({ name }) => name);
	});

const bars = async () => {
	const { check, context, open, page, shot } = await openWindow();

	await check('every viewer has the same bar, as tall', async () => {
		const heights = [];

		for (const name of NAMES) {
			await open(name);
			heights.push(
				Math.round(
					(await page.locator('[data-viewer-bar]').boundingBox())
						.height,
				),
			);

			const cut = await cutInBar(page);

			expect(cut.length === 0, `${name}: cut in its bar: ${cut}`);
		}
		expect(
			new Set(heights).size === 1,
			`bars of several heights: ${heights}`,
		);
	});

	await check('its folder and its path are at hand', async () => {
		await page
			.locator('[data-viewer-bar]')
			.getByRole('button', { name: 'More options' })
			.click();
		await page.getByRole('menuitem', { name: 'Copy the path' }).waitFor();
		await page.keyboard.press('Escape');
	});

	await check('with little room nothing of the bar is cut', async () => {
		await page.setViewportSize({ height: 820, width: 900 });
		for (const name of NAMES) {
			await open(name);

			const cut = await cutInBar(page);

			await shot(`narrow-${name}`);
			expect(cut.length === 0, `${name}: cut in its bar: ${cut}`);
		}
	});
	await context.close();
};

/** The viewers in another way of looking: none of it is cut nor out of its bar. */
const variant = async ({ density = 'default', name, ...options }) => {
	const { check, context, open, page, shot } = await openWindow(options);

	await check(`${name}: nothing is cut`, async () => {
		await page.evaluate((value) => {
			document.documentElement.dataset.density = value;
		}, density);
		for (const file of NAMES) {
			await open(file);
			await page.waitForTimeout(500);
			await shot(`${name}-${file}`);

			const cut = await cutInBar(page);

			expect(cut.length === 0, `${file}: cut in its bar: ${cut}`);
		}

		// after many tabs, the one on show is in sight
		const tab = page.locator('[role=tab][aria-selected=true]').first();
		const [own, list] = await Promise.all([
			tab.boundingBox(),
			page.getByRole('tablist').first().boundingBox(),
		]);

		expect(
			own.y >= list.y - 1 &&
				own.y + own.height <= list.y + list.height + 1,
			'the tab on show is out of sight',
		);
	});
	await context.close();
};

const documents = async () => {
	const { check, context, open, page, shot } = await openWindow({
		colorScheme: 'dark',
	});
	const viewer = page.locator('[data-pdf-viewer]');
	const field = page.getByRole('textbox', { exact: true, name: 'Page' });
	const sheet = (number) => viewer.locator(`[data-page="${number}"]`);
	const scroller = viewer.getByRole('document');
	const top = () => scroller.evaluate((element) => element.scrollTop);

	await open('report.pdf');

	await check('a PDF is drawn, with its text over it', async () => {
		await sheet(1).locator('canvas').waitFor();
		await sheet(1).getByText('Weekly report').waitFor();

		const { height, width } = await sheet(1)
			.getByText('Weekly report')
			.boundingBox();

		// it is over the letters that were drawn: 28 points, and as wide
		expect(
			height > 24 && width > 120 && width < 320,
			`the text is ${width} by ${height}`,
		);
		expect((await top()) === 0, 'it does not start at its start');
		expect(
			(await viewer.locator('[data-page]').count()) < 5,
			'pages out of sight are drawn',
		);
		await shot('pdf-1');
	});

	await check('a link of it goes to its place', async () => {
		await sheet(1).locator('a').nth(2).click();
		await sheet(4).getByText('Waiting time').waitFor();
		expect((await field.inputValue()) === '4', 'it is not on page 4');
	});

	await check(
		'a page is gone to by its number, and by its arrows',
		async () => {
			await field.fill('2');
			await field.press('Enter');
			await sheet(2).getByText('Opening hours').waitFor();
			await viewer.getByRole('button', { name: 'Next page' }).click();
			await page.waitForTimeout(150);
			expect(
				(await field.inputValue()) === '3',
				'the arrow did not go on',
			);
			await field.fill('99');
			await field.press('Enter');
			await page.waitForTimeout(150);
			expect((await field.inputValue()) === '5', 'it went past its end');
		},
	);

	await check('its index and its pages go through it', async () => {
		await viewer
			.getByRole('button', { exact: true, name: 'Page 1' })
			.click();
		await page.waitForTimeout(150);
		expect((await field.inputValue()) === '1', 'its first page');
		await viewer
			.getByRole('radio', { name: 'Contents' })
			.check({ force: true });
		await viewer
			.getByRole('complementary')
			.getByRole('button', { name: 'Visits' })
			.click();
		await page.waitForTimeout(150);
		expect((await field.inputValue()) === '3', 'its index');
		await shot('pdf-2-index');
	});

	await check(
		'what is looked for is counted, painted and gone to',
		async () => {
			await field.fill('1');
			await field.press('Enter');
			await scroller.focus();
			await page.keyboard.press('Control+f');
			await page.keyboard.type('THURSDAY');
			await page.getByText('1 of 2', { exact: true }).waitFor();
			await page.waitForFunction(
				() => (CSS.highlights.get('pdf-current')?.size ?? 0) > 0,
			);
			expect((await field.inputValue()) === '3', 'it did not go to it');
			const inSight = () =>
				page.evaluate(() => {
					const [range] = CSS.highlights.get('pdf-current');
					const box = range.getBoundingClientRect();
					const pane = document
						.querySelector('[data-pdf-viewer] [role="document"]')
						.getBoundingClientRect();

					return box.top > pane.top && box.bottom < pane.bottom - 60;
				});

			expect(await inSight(), 'what was found is out of sight');
			await shot('pdf-3-found');
			await page.keyboard.press('Enter');
			await page.getByText('2 of 2', { exact: true }).waitFor();
			await page.waitForTimeout(150);
			expect((await field.inputValue()) === '5', 'nor to the next');
			await page.keyboard.press('Escape');
			await page.waitForFunction(
				() =>
					(CSS.highlights.get('pdf-current')?.size ?? 0) +
						(CSS.highlights.get('pdf-found')?.size ?? 0) ===
					0,
			);
		},
	);

	await check('closer or further, it stays on its page', async () => {
		await field.fill('3');
		await field.press('Enter');
		await scroller.focus();
		for (const key of ['+', '+', '+', '0', '-', '0', '0']) {
			await page.keyboard.press(key);
			await page.waitForTimeout(80);
			expect((await field.inputValue()) === '3', `${key} left its page`);
		}

		const box = await scroller.boundingBox();

		await page.mouse.move(box.x + 200, box.y + 200);
		await page.keyboard.down('Control');
		await page.mouse.wheel(0, -240);
		await page.keyboard.up('Control');
		await page.waitForTimeout(150);
		expect((await field.inputValue()) === '3', 'the wheel left its page');
	});

	await check('in a dark theme its pages can be dark', async () => {
		const drawn = () =>
			sheet(3)
				.locator('canvas')
				.locator('..')
				.evaluate((element) => getComputedStyle(element).filter);
		const button = page.getByRole('button', { name: /^Pages as dark/u });

		expect((await drawn()) === 'none', 'they start dark');
		await button.click();
		expect((await drawn()).includes('invert'), 'they are not dark');
		await shot('pdf-4-dark');
		await button.click();
	});

	await check('a picture is seen from closer, on either ground', async () => {
		await open('figure.svg');
		await page.getByText('720 × 420 · SVG').waitFor();

		const image = page.getByRole('img', { name: 'figure.svg' });
		const before = await image.boundingBox();

		await page.getByRole('button', { name: 'Zoom in' }).click();
		await page.waitForTimeout(100);
		expect(
			(await image.boundingBox()).width > before.width * 1.1,
			'it is as large',
		);
		await page.getByRole('button', { name: 'Show all of it' }).click();
		await page.getByRole('button', { name: 'Dark ground' }).click();
		await shot('picture-dark-ground');
		await page.getByRole('button', { name: 'Dark ground' }).click();
		await shot('picture');
	});
	await context.close();
};

/** The parts of code a theme may give a colour to (themes/theme.model.ts). */
const PARTS = [
	'comment',
	'keyword',
	'string',
	'number',
	'type',
	'name',
	'function',
	'meta',
	'invalid',
	'variable',
	'property',
	'constant',
	'definition',
	'decorator',
	'tag',
	'attribute',
	'operator',
	'punctuation',
	'regexp',
];

/** The part whose colour one takes in a theme that does not say it. */
const TAKEN_FROM = {
	attribute: 'type',
	constant: 'number',
	decorator: 'meta',
	definition: 'function',
	operator: 'meta',
	property: 'name',
	punctuation: 'meta',
	regexp: 'string',
	tag: 'keyword',
	variable: 'function',
};

/** The colours the levels of the brackets take, in turn (rainbow-brackets.extension.ts). */
const BRACKETS = ['keyword', 'number', 'string', 'function', 'type'];

/** A document in each language, with some of its words and the part each one is. */
const CODE = [
	[
		'service.ts',
		{
			"'./inject.ts'": 'string',
			'/^[a-z]+-\\d{2}$/u': 'regexp',
			500: 'number',
			';': 'punctuation',
			'=': 'operator',
			book: 'definition',
			Bookings: 'type',
			const: 'keyword',
			false: 'constant',
			Injectable: 'decorator',
			LIMIT: 'name',
			taken: 'property',
			test: 'function',
		},
	],
	[
		'Panel.tsx',
		{
			'aria-label': 'attribute',
			className: 'attribute',
			false: 'constant',
			length: 'property',
			PanelProps: 'type',
			section: 'tag',
			useState: 'function',
		},
	],
	[
		'triage.py',
		{
			'# the oldest go first': 'comment',
			age: 'property',
			dataclass: 'decorator',
			is_adult: 'definition',
			None: 'constant',
			Patient: 'type',
			sort: 'function',
		},
	],
	[
		'triage.rs',
		{
			'#[derive(Debug, Clone)]': 'decorator',
			'::': 'punctuation',
			'>=': 'operator',
			is_adult: 'definition',
			name: 'property',
			true: 'constant',
			usize: 'type',
		},
	],
	[
		'Booking.java',
		{
			'+': 'operator',
			'@Override': 'decorator',
			Booking: 'type',
			null: 'constant',
			size: 'function',
			toString: 'definition',
		},
	],
	[
		'Booking.cs',
		{
			'"Use IsFull"': 'string',
			500: 'number',
			'>=': 'operator',
			class: 'keyword',
			int: 'type',
			null: 'constant',
		},
	],
	[
		'rooms.sql',
		{
			"'2026-01-01'": 'string',
			'(': 'punctuation',
			'>=': 'operator',
			FALSE: 'constant',
			NULL: 'constant',
			SELECT: 'keyword',
			VARCHAR: 'type',
		},
	],
	[
		'clinic.json',
		{
			'"clinic"': 'string',
			'"name"': 'property',
			500: 'number',
			'{': 'punctuation',
			null: 'constant',
			true: 'constant',
		},
	],
	[
		'clinic.yaml',
		{
			'"18:00"': 'string',
			'&hours': 'variable',
			8.5: 'number',
			name: 'property',
			true: 'constant',
			'~': 'constant',
		},
	],
	[
		'Triage.mac',
		{
			'##class': 'keyword',
			'#include': 'meta',
			$$$LIMIT: 'function',
			$horolog: 'variable',
			$order: 'function',
			'..#MAXROWS': 'constant',
			'.Age': 'property',
			':count': 'name',
			'?1.3N': 'regexp',
			'^Triage': 'variable',
			'Clinic.Patient': 'type',
			first: 'definition',
			LIMIT: 'definition',
		},
	],
	[
		'Visit.cls',
		{
			$$$OK: 'function',
			'%String': 'type',
			'^ClinicVisit': 'variable',
			Close: 'definition',
			Code: 'property',
			MAXLEN: 'attribute',
			python: 'constant',
			Required: 'attribute',
		},
	],
];

/** The colour each part of code has where the document on show is. */
const coloursOfParts = (page) =>
	page.locator('.cm-editor:visible').evaluate((editor, parts) => {
		const probe = document.createElement('span');

		editor.append(probe);

		const found = Object.fromEntries(
			parts.map((part) => {
				probe.style.color = `var(--syntax-${part})`;

				return [part, getComputedStyle(probe).color];
			}),
		);

		probe.remove();

		return found;
	}, PARTS);

/** The colours the pieces of the document on show that say a text are painted with. */
const coloursOfWord = (page, word) =>
	page.locator('.cm-content:visible').evaluate((content, wanted) => {
		const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
		const found = [];

		while (walker.nextNode())
			if (walker.currentNode.data === wanted)
				found.push(
					getComputedStyle(walker.currentNode.parentElement).color,
				);

		return found;
	}, word);

/** Opens each document and says which of its words are not painted as their part. */
const wrongWords = async (page, open, documents = CODE) => {
	const wrong = [];

	for (const [file, words] of documents) {
		await open(file);
		await page
			.locator('.cm-content:visible .cm-line span')
			.first()
			.waitFor();
		// what is read after the first lines is painted a moment later
		await page.waitForTimeout(400);

		const colours = await coloursOfParts(page);

		for (const [word, part] of Object.entries(words)) {
			const found = await coloursOfWord(page, word);

			if (!found.includes(colours[part]))
				wrong.push(
					`${file}: «${word}» is ${
						found
							.map(
								(colour) =>
									PARTS.filter(
										(one) => colours[one] === colour,
									).join('|') || colour,
							)
							.join(', ') || 'not there'
					}, not ${part}`,
				);
		}
	}

	return wrong;
};

/** The colours of code in a window: as they were, each part its own, and of a theme. */
const code = async ({ colorScheme, parts, theme }) => {
	const { check, context, open, page, shot } = await openWindow({
		colorScheme,
	});
	const settings = page.getByRole('dialog', { name: 'Settings' });
	const aid = async (name, isOn) => {
		await page
			.getByRole('button', { exact: true, name: 'Settings' })
			.click();
		await goToSetting(settings, 'editor/view');
		await settings.getByRole('switch', { name }).setChecked(isOn);
		await leaveSettings(page);
	};

	await check(
		`${colorScheme}: with no theme a part has the colour it had`,
		async () => {
			await open('Panel.tsx');

			const colours = await coloursOfParts(page);

			for (const [part, from] of Object.entries(TAKEN_FROM))
				expect(
					colours[part] === colours[from],
					`${part} is ${colours[part]}, and ${from} is ${colours[from]}`,
				);

			const wrong = await wrongWords(page, open);

			expect(wrong.length === 0, wrong.join('; '));
		},
	);

	await check(
		`${colorScheme}: each part of code has a colour of its own`,
		async () => {
			// what a theme that says every part gives
			const said = await page.addStyleTag({
				content: `:root { ${PARTS.map(
					(part, at) =>
						`--app-syntax-${part}: rgb(${at * 12 + 5}, 100, ${250 - at * 12})`,
				).join('; ')} }`,
			});

			await open('Panel.tsx');

			const colours = await coloursOfParts(page);

			expect(
				new Set(Object.values(colours)).size === PARTS.length,
				`some parts share a colour: ${JSON.stringify(colours)}`,
			);

			const wrong = await wrongWords(page, open);

			await said.evaluate((style) => style.remove());
			expect(wrong.length === 0, wrong.join('; '));
		},
	);

	await check(
		`${colorScheme}: ${theme} gives the parts it says`,
		async () => {
			await page
				.getByRole('button', { name: 'Search or run a command' })
				.click();
			await page
				.getByRole('combobox', { name: 'Search' })
				.fill('change the colour theme');
			await page.keyboard.press('Enter');
			await page
				.getByRole('option', { name: /Vektora/u })
				.first()
				.waitFor();
			await page.getByRole('combobox', { name: 'Search' }).fill(theme);
			await page.getByRole('option', { name: theme }).first().waitFor();
			await page.keyboard.press('Enter');
			await page.waitForFunction(
				(scheme) => document.documentElement.dataset.theme === scheme,
				colorScheme,
			);
			await open('Panel.tsx');
			await page.waitForFunction(
				() =>
					getComputedStyle(document.documentElement).getPropertyValue(
						'--app-syntax-tag',
					) !== '',
			);

			const colours = await coloursOfParts(page);

			for (const part of parts)
				expect(
					colours[part] !== colours[TAKEN_FROM[part]],
					`${part} is ${colours[part]}, as ${TAKEN_FROM[part]}`,
				);

			const wrong = await wrongWords(page, open);

			expect(wrong.length === 0, wrong.join('; '));
			for (const file of ['Panel.tsx', 'service.ts', 'Triage.mac']) {
				await open(file);
				await page.waitForTimeout(400);
				await shot(`code-${colorScheme}-${file}`);
			}
		},
	);

	await check(
		`${colorScheme}: brackets by their depth and guides, when asked for`,
		async () => {
			const brackets = page.locator(
				'.cm-content:visible [class*="cm-rainbow-"]',
			);
			const guides = page.locator(
				'.cm-content:visible .cm-indent-guides',
			);

			await open('service.ts');
			expect(
				(await brackets.count()) + (await guides.count()) === 0,
				'they are there before they are asked for',
			);
			await aid('Brackets in colours', true);
			await aid('Indentation guides', true);
			await brackets.first().waitFor();
			await guides.first().waitFor();

			const colours = await coloursOfParts(page);
			const levels = await brackets.evaluateAll((marks) =>
				marks.map((mark) => [
					Number(mark.className.match(/cm-rainbow-(\d)/u)[1]),
					getComputedStyle(mark).color,
					// the letter itself, which the grammar paints too
					getComputedStyle(mark.querySelector('span') ?? mark).color,
				]),
			);

			expect(
				new Set(levels.map(([level]) => level)).size >= 3,
				`only ${levels.length} brackets, of few levels`,
			);
			for (const [level, own, letter] of levels)
				expect(
					own === colours[BRACKETS[level]] && letter === own,
					`a bracket of level ${level} is ${own} and ${letter}, not ${colours[BRACKETS[level]]}`,
				);

			const drawn = await guides.evaluateAll((lines) =>
				lines.map((line) => {
					const style = getComputedStyle(line);

					return {
						image: style.backgroundImage,
						levels: Number(
							line.style.getPropertyValue('--indent-levels'),
						),
						text: line.textContent,
						width: Number.parseFloat(style.backgroundSize),
					};
				}),
			);
			const widths = new Map(
				drawn.map(({ levels: count, width }) => [count, width]),
			);

			expect(
				drawn.every(({ image }) => image.includes('gradient')),
				'a guide is not drawn',
			);
			expect(
				widths.get(2) > widths.get(1) * 1.9 &&
					widths.get(2) < widths.get(1) * 2.1,
				`two levels are ${widths.get(2)} wide, and one is ${widths.get(1)}`,
			);
			expect(
				drawn.some(
					({ levels: count, text }) => count === 2 && text === '',
				),
				'an empty line inside a block has no guides',
			);
			await shot(`code-${colorScheme}-aids`);
			await open('triage.py');
			await page.waitForTimeout(400);
			await shot(`code-${colorScheme}-aids-python`);
			await open('service.ts');
			await aid('Brackets in colours', false);
			await aid('Indentation guides', false);
			await brackets.first().waitFor({ state: 'detached' });
			await guides.first().waitFor({ state: 'detached' });
		},
	);
	await context.close();
};

try {
	await Promise.all([bars(), documents()]);
	await Promise.all([
		code({
			colorScheme: 'light',
			parts: ['variable', 'decorator', 'tag', 'attribute', 'regexp'],
			theme: 'One Light',
		}),
		code({
			colorScheme: 'dark',
			parts: [
				'variable',
				'property',
				'constant',
				'decorator',
				'tag',
				'operator',
				'punctuation',
				'regexp',
			],
			theme: 'Night Owl',
		}),
	]);
	await Promise.all([
		variant({ contrast: 'more', name: 'contrast-light' }),
		variant({
			colorScheme: 'dark',
			contrast: 'more',
			name: 'contrast-dark',
		}),
		variant({ density: 'compact', name: 'compact' }),
		variant({ density: 'touch', name: 'touch', reducedMotion: 'reduce' }),
	]);
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
