#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that dragging the
 * edge of a pane does not make its terminals flicker: every frame that is painted
 * meanwhile has their text, and their programs are told of a new size a few times, and
 * not at each step.
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/resize-check.mjs [--shots <dir>]
 *
 * Env: RENDERER (webgl | dom), VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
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

const browser = await chromium.launch({
	args: ['--enable-unsafe-swiftshader'],
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

try {
	const page = await browser.newPage({
		colorScheme: 'dark',
		viewport: { height: 700, width: 1200 },
	});

	page.setDefaultTimeout(8000);
	// the preview draws with the page, and the app with the GPU: it is what empties
	if (process.env.RENDERER !== 'dom')
		await page.route(/ipc\.browser\.ts/u, async (route) => {
			const response = await route.fetch();

			await route.fulfill({
				body: (await response.text()).replace(
					/renderer: ['"]dom['"]/u,
					"renderer: 'webgl'",
				),
				response,
			});
		});
	await page.goto(url, { waitUntil: 'networkidle' });
	await page
		.getByRole('button', { name: /^New terminal/u })
		.first()
		.click();
	await page.keyboard.press('Control+Shift+D');
	await page.locator('.xterm').nth(1).waitFor();

	for (const index of [0, 1]) {
		await page.locator('.xterm').nth(index).click();
		for (let line = 0; line < 12; line += 1) {
			await page.keyboard.type('echo ################################');
			await page.keyboard.press('Enter');
		}
	}

	const edge = await page
		.locator('[data-workspace]')
		.getByRole('slider')
		.first()
		.boundingBox();
	const area = await page.locator('[data-workspace]').boundingBox();
	const x = edge.x + edge.width / 2;
	const y = edge.y + edge.height / 2;
	const sizes = () =>
		page.evaluate(() =>
			[...document.querySelectorAll('.xterm-screen')].map(
				({ clientWidth }) => clientWidth,
			),
		);
	const before = await sizes();
	const isGpu = (await page.locator('.xterm-screen canvas').count()) > 0;
	const client = await page.context().newCDPSession(page);
	const frames = [];

	client.on('Page.screencastFrame', ({ data, sessionId }) => {
		frames.push(data);
		void client.send('Page.screencastFrameAck', { sessionId });
	});
	// how many times a terminal takes another size
	await page.evaluate(() => {
		globalThis.changes = 0;
		globalThis.rests = 0;

		let last = Infinity;

		// a busy computer drags by fits and starts: a size may be taken at each rest
		new ResizeObserver(() => {
			if (performance.now() - last > 80) globalThis.rests += 1;
			last = performance.now();
		}).observe(document.querySelector('.xterm').parentElement);
		new MutationObserver((all) => {
			globalThis.changes += new Set(all.map(({ target }) => target)).size;
		}).observe(document.querySelector('.xterm-screen'), {
			attributeFilter: ['style'],
		});
	});
	await client.send('Page.startScreencast', { format: 'png' });
	await page.mouse.move(x, y);
	await page.mouse.down();
	for (let step = 1; step <= 60; step += 1) {
		await page.mouse.move(x - step * 3, y);
		await page.waitForTimeout(16);
	}
	await page.mouse.up();
	await page.waitForTimeout(500);
	await client.send('Page.stopScreencast');

	const after = await sizes();
	const { changes, rests } = await page.evaluate(() => ({
		changes: globalThis.changes,
		rests: globalThis.rests,
	}));
	const reader = await browser.newPage();
	/** How many points of light the terminals of each frame have. */
	const lights = await reader.evaluate(
		async ({ area: { height, width, x: left, y: top }, frames: all }) => {
			const canvas = new OffscreenCanvas(width, height);
			const context = canvas.getContext('2d', {
				willReadFrequently: true,
			});
			const counts = [];

			for (const data of all) {
				const picture = await createImageBitmap(
					await (await fetch(`data:image/png;base64,${data}`)).blob(),
				);

				context.drawImage(picture, -left, -top);

				const { data: points } = context.getImageData(
					0,
					60,
					width,
					height - 80,
				);
				let light = 0;

				for (let at = 0; at < points.length; at += 4)
					if (points[at] + points[at + 1] + points[at + 2] > 330)
						light += 1;

				counts.push(light);
			}

			return counts;
		},
		{ area, frames },
	);
	const [full] = lights;
	// one of the two with no text leaves less than half; an edge that covers some, more
	const empty = lights.flatMap((light, index) =>
		light < full * 0.55 ? [index] : [],
	);

	if (shots && empty.length > 0)
		writeFileSync(
			join(shots, 'empty.png'),
			Buffer.from(frames[empty[0]], 'base64'),
		);
	if (shots) await page.screenshot({ path: join(shots, 'after.png') });

	const failed = [
		!isGpu &&
			process.env.RENDERER !== 'dom' &&
			'the terminals are not drawn by the GPU',
		full < 100 && 'there was no text to begin with',
		empty.length > 0 &&
			`${empty.length} frames have a terminal with no text`,
		changes > 2 + rests * 2 &&
			`a terminal took ${changes} sizes while it was dragged`,
		!(after[0] < before[0] && after[1] > before[1]) &&
			'the terminals do not fill their panes',
	].filter(Boolean);

	console.log(
		JSON.stringify(
			{
				after,
				before,
				changes,
				rests,
				empty: empty.length,
				failed,
				frames: frames.length,
			},
			null,
			2,
		),
	);
	process.exitCode = failed.length > 0 ? 1 : 0;
} finally {
	await browser.close();
}
