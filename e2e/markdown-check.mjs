// @ts-check
/**
 * Checks, in a real browser against the dev server (`bun run dev`), what a page
 * of Markdown has besides its text (maths, diagrams, notes, tabs, an index), a page of
 * MDX, and how the page and its source move together. The core is imitated (src/app/ipc/ipc.browser.ts).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/markdown-check.mjs [--shots <dir>]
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

const url = process.env.VEKTORA_URL ?? 'http://localhost:1420';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];

const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 3).join(' '),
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

try {
	const page = await browser.newPage({
		viewport: { height: 860, width: 1280 },
	});
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const article = () => page.getByRole('article', { name: /Preview of/u });
	const open = async (name) => {
		await page.keyboard.press('Control+P');
		await page.getByRole('combobox').fill(name);
		await page.getByRole('option', { name }).first().waitFor();
		await page.keyboard.press('Enter');
		await page
			.getByRole('article', { name: `Preview of ${name}` })
			.waitFor();
	};
	const until = async (holds, message) => {
		for (let count = 0; count < 40; count += 1) {
			// eslint-disable-next-line no-await-in-loop -- one look after another
			if (await holds()) return;
			// eslint-disable-next-line no-await-in-loop -- as above
			await page.waitForTimeout(100);
		}

		throw new Error(message);
	};

	page.setDefaultTimeout(9000);
	page.on('console', (message) => {
		if (message.type() === 'error')
			problems.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await page.goto(url, { waitUntil: 'networkidle' });
	await page
		.getByRole('button', { name: /^New terminal/u })
		.first()
		.click();
	await page.getByRole('tab').first().waitFor();
	await open('guide.md');

	await check('maths, emoji and marks are drawn', async () => {
		await article().locator('.katex-display').waitFor();
		expect(
			(await article().locator('.katex-error').count()) === 0,
			'some maths are wrong',
		);
		await article().getByText('🚀').waitFor();
		await article().locator('mark', { hasText: 'mark' }).waitFor();
		await article()
			.locator('[data-front] td', { hasText: 'clinic' })
			.waitFor();
	});

	await check('notes, with their names', async () => {
		await article()
			.locator('[data-note="tip"]', { hasText: 'Tip' })
			.waitFor();
		await article()
			.locator('[data-note="warning"]', { hasText: 'Careful' })
			.waitFor();
		await shot('01-guide');
	});

	await check(
		'a quote is copied with its numbers and its format',
		async () => {
			await page
				.context()
				.grantPermissions(['clipboard-read', 'clipboard-write']);

			const quote = article().locator('blockquote', { hasText: 'two' });

			await quote.hover();
			await quote.locator('button[data-quote-copy]').click();
			await quote.getByRole('button', { name: 'Copied' }).waitFor();

			const { html, text } = await page.evaluate(async () => {
				const [item] = await navigator.clipboard.read();
				const of = async (type) => (await item.getType(type)).text();

				return {
					html: await of('text/html'),
					text: await of('text/plain'),
				};
			});

			expect(
				text.replaceAll('\r', '') ===
					'Hello, about your two questions:\n\n1. Core asks for it.\n2. It is not kept:\n   - not the date\n\nThank you,',
				`the text is ${JSON.stringify(text)}`,
			);
			expect(
				/<p>Hello, about your <strong>two<\/strong> questions:<\/p>/u.test(
					html,
				) &&
					/<ol>\s*<li>/u.test(html) &&
					!/class=|<button|Copied/u.test(html),
				`the page is ${html}`,
			);
		},
	);

	await check('the index leads to each part', async () => {
		const index = article().getByRole('navigation', {
			name: 'On this page',
		});

		await index.getByRole('link', { name: 'Diagrams' }).click();
		await until(
			() =>
				article()
					.getByRole('heading', { name: 'Diagrams' })
					.evaluate((heading) => {
						const { top } = heading.getBoundingClientRect();

						return top > 0 && top < 400;
					}),
			'it did not go there',
		);
	});

	await check('a diagram is drawn, one that is wrong says why', async () => {
		await article().locator('figure svg').first().waitFor();
		await article().getByText('This diagram cannot be drawn').waitFor();
		await shot('02-diagrams');
		await article()
			.locator('figure', { has: page.locator('svg') })
			.hover();
		await article().getByRole('button', { name: 'Enlarge' }).click();

		const dialog = page.getByRole('dialog', { name: 'Diagram' });

		await dialog.locator('svg[id^="vektora-mermaid"]').waitFor();
		await dialog.getByRole('button', { name: 'Zoom in' }).click();
		await shot('03-enlarged');
		await page.keyboard.press('Escape');
		await dialog.waitFor({ state: 'hidden' });
	});

	await check(
		'code has its title, its lines and a button to copy',
		async () => {
			const frame = article().locator('[data-code-frame]', {
				hasText: 'health.ts',
			});

			await frame
				.locator('[data-mark="marked"][data-number="2"]')
				.waitFor();
			await article().locator('[data-mark="added"]').waitFor();
			await page
				.context()
				.grantPermissions(['clipboard-read', 'clipboard-write']);
			await frame.getByRole('button', { name: 'Copy' }).click();
			await frame.getByRole('button', { name: 'Copied' }).waitFor();

			const copied = await page.evaluate(() =>
				navigator.clipboard.readText(),
			);

			expect(
				copied.replaceAll('\r\n', '\n') ===
					"const isUp = true;\nexport const health = () => (isUp ? 'ok' : 'down');",
				`it copied ${copied}`,
			);
		},
	);

	await check('tabs show one part at a time', async () => {
		await article().getByRole('tab', { name: 'npm' }).click();
		await article().getByText('npm install').waitFor();
		expect(
			!(await article().getByText('bun install').isVisible()),
			'both are seen',
		);
	});

	await check(
		'a task is marked in the text, which is not saved',
		async () => {
			await article().getByRole('checkbox').nth(1).click();
			await page.getByText('Not saved').first().waitFor();
			await until(
				() => article().getByRole('checkbox').nth(1).isChecked(),
				'it is not marked',
			);
			await page
				.getByRole('radiogroup', { name: 'What to show' })
				.getByRole('radio', { name: 'Split' })
				.click();
			await page
				.locator('.cm-line', { hasText: '- [x] two' })
				.first()
				.waitFor({ state: 'attached' });
		},
	);

	await check('the page and its source move together', async () => {
		const scroller = page.locator('.cm-scroller:visible');
		const top = () =>
			article().evaluate((element) => element.parentElement.scrollTop);

		await scroller.evaluate((element) => {
			element.scrollTop = 100;
		});
		await page.waitForTimeout(300);
		await scroller.evaluate((element) => {
			element.scrollTop = 0;
		});
		await until(
			async () => (await top()) < 5,
			'the page is not at its top',
		);
		await page.waitForTimeout(300);
		await scroller.evaluate((element) => {
			element.scrollTop = element.scrollHeight / 2;
		});
		await until(async () => (await top()) > 200, 'the page stays');
		await shot('04-split');
		await page.waitForTimeout(300);
		await article().evaluate((element) => {
			element.parentElement.scrollTop = 0;
		});
		await until(
			() => scroller.evaluate((element) => element.scrollTop < 60),
			'the source stays',
		);
	});

	await check('a page of MDX, with nothing of it run', async () => {
		await open('welcome.mdx');
		await article().getByRole('heading', { name: 'Welcome 2.1' }).waitFor();
		await article()
			.locator('[data-note="note"]', { hasText: 'Read me' })
			.waitFor();
		await article().getByRole('tab', { name: 'Linux' }).click();
		await article().getByText('bash').waitFor();
		await article().getByText('<Chart data={rows}>').waitFor();
		await article()
			.getByText('Code of the page (it is not run)')
			.first()
			.waitFor();
		await shot('05-mdx');
		await article().getByRole('link', { name: 'Guide' }).click();
		await page
			.getByRole('article', { name: 'Preview of guide.md' })
			.waitFor();
	});

	await check('a wide page has its index at its side', async () => {
		await page
			.getByRole('radiogroup', { name: 'What to show' })
			.getByRole('radio', { name: 'Preview' })
			.click();
		await page.setViewportSize({ height: 900, width: 2000 });
		await page
			.getByRole('navigation', { name: 'On this page' })
			.first()
			.getByRole('link', { name: 'Tabs' })
			.waitFor();
		await shot('06-wide');
	});
} finally {
	await browser.close();
}

for (const { error, name, ok } of results)
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${error ? ` - ${error}` : ''}`);
for (const problem of problems) console.log(`PROBLEM ${problem}`);

process.exitCode = results.some(({ ok }) => !ok) || problems.length > 0 ? 1 : 0;
