#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), how the client of
 * APIs looks: at three widths, light, dark and in high contrast, and in the three
 * densities, nothing is cut nor wider than its place, what is pressed is large enough,
 * and what each method and status says can be read. The core is imitated.
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/api-look-check.mjs [--shots <dir>]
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

const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};

/**
 * What is wrong of the client as it is drawn: what is cut, what goes out of it, what
 * is too small to press, and what is hard to read on its ground.
 *
 * @returns what is wrong, in words
 */
const faults = () => {
	const root = document.querySelector('[data-api-client]');
	const box = root.getBoundingClientRect();
	const wrong = [];
	const paint = document.createElement('canvas').getContext('2d');
	const rgba = (color) => {
		paint.clearRect(0, 0, 1, 1);
		paint.fillStyle = color;
		paint.fillRect(0, 0, 1, 1);

		return [...paint.getImageData(0, 0, 1, 1).data];
	};
	const light = (color) => {
		const [red, green, blue] = color.map((part) => {
			const share = part / 255;

			return share <= 0.040_45
				? share / 12.92
				: ((share + 0.055) / 1.055) ** 2.4;
		});

		return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
	};
	const ground = (node) => {
		const layers = [];

		for (let at = node; at; at = at.parentElement) {
			const [red, green, blue, alpha] = rgba(
				getComputedStyle(at).backgroundColor,
			);

			layers.push([red, green, blue, alpha / 255]);
			if (alpha === 255) break;
		}

		return layers.reduceRight(
			(under, [red, green, blue, alpha]) =>
				[red, green, blue].map(
					(part, at) => part * alpha + under[at] * (1 - alpha),
				),
			[255, 255, 255],
		);
	};
	const nameOf = (node) =>
		`${node.getAttribute('aria-label') ?? node.textContent.trim().slice(0, 30)}`;

	if (root.scrollWidth - root.clientWidth > 1)
		wrong.push(`it is ${root.scrollWidth - root.clientWidth} px too wide`);

	for (const node of root.querySelectorAll('button, input, [role="tab"]')) {
		const { height, left, right, width } = node.getBoundingClientRect();
		const style = getComputedStyle(node);
		// what is scrolled out of its own list is not cut: it is gone to
		const scrolls = node.closest('[role="tablist"]');

		if (width === 0 || style.visibility === 'hidden') continue;
		if (!scrolls && (left < box.left - 1 || right > box.right + 1))
			wrong.push(`${nameOf(node)} goes out of the client`);
		if (node.type !== 'checkbox' && Math.min(height, width) < 19)
			wrong.push(
				`${nameOf(node)} is ${Math.round(width)} × ${Math.round(height)}`,
			);
	}

	for (const node of document.querySelectorAll(
		'[data-method], [data-api-client] [data-tone]',
	)) {
		const own = node.textContent.trim();

		if (own === '' || node.getBoundingClientRect().width === 0) continue;

		const text = light(rgba(getComputedStyle(node).color).slice(0, 3));
		const under = light(ground(node));
		const ratio =
			(Math.max(text, under) + 0.05) / (Math.min(text, under) + 0.05);

		if (ratio < 4.5)
			wrong.push(`${own.slice(0, 20)} is read at ${ratio.toFixed(2)}`);
	}

	return [...new Set(wrong)];
};

const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

/** Goes through the client in one way of looking. */
const look = async ({ contrast, density, scheme, width }) => {
	const name = `${width}-${scheme}-${density}${contrast ? '-contrast' : ''}`;
	const context = await browser.newContext({
		colorScheme: scheme,
		contrast: contrast ? 'more' : 'no-preference',
		viewport: { height: 860, width },
	});
	const page = await context.newPage();
	const shot = async (part) => {
		if (shots)
			await page.screenshot({ path: join(shots, `${name}-${part}.png`) });
	};
	const wrong = [];
	const inspect = async (part) => {
		await page.waitForTimeout(250);
		await shot(part);
		wrong.push(
			...(await page.evaluate(faults)).map((one) => `${part}: ${one}`),
		);
	};

	page.setDefaultTimeout(6000);
	page.on('console', (entry) => {
		if (entry.type() === 'error')
			problems.push(`${name}: ${entry.text().slice(0, 300)}`);
	});
	page.on('pageerror', (error) => problems.push(`${name}: ${error.message}`));

	try {
		await page.goto(url, { timeout: 40_000, waitUntil: 'networkidle' });
		await page.evaluate((value) => {
			document.documentElement.dataset.density = value;
		}, density);
		await page
			.getByRole('button', { name: /^New terminal/u })
			.first()
			.click();
		await page.keyboard.press('Control+Shift+H');

		const tree = page.getByRole('treeitem');

		for (const request of [/Log in/u, /Add a user/u, /My user/u])
			await tree.filter({ hasText: request }).dblclick();

		const client = page.locator('[data-api-client]');

		await client.waitFor();
		await inspect('request');

		const address = client.getByRole('textbox', {
			exact: true,
			name: 'Address',
		});

		await address.click();
		await page.keyboard.press('Control+A');
		await page.keyboard.type('https://api.example.com/wards');
		await page.keyboard.press('Control+Enter');
		await page.getByRole('button', { name: 'Trust and send' }).click();
		await client.locator('[data-answer]').waitFor();
		await inspect('answer');

		for (const part of [
			'Headers',
			'Auth',
			'Body',
			'Before',
			'After',
			'Options',
		]) {
			await client
				.getByRole('region', { exact: true, name: 'Request' })
				.getByRole('tab', { name: new RegExp(`^${part}`, 'u') })
				.click();
			await inspect(part.toLowerCase());
		}

		await client.getByRole('button', { name: 'Answer beside' }).click();
		await inspect('beside');
		results.push({
			error: wrong.join('; ') || undefined,
			name,
			ok: wrong.length === 0,
		});
	} catch (error) {
		await shot('failed');
		results.push({
			error: [
				...wrong,
				String(error).split('\n').slice(0, 5).join(' / '),
			].join('; '),
			name,
			ok: false,
		});
	} finally {
		await context.close();
	}
};

try {
	const looks = [
		{ density: 'default', scheme: 'light', width: 1480 },
		{ density: 'default', scheme: 'dark', width: 1480 },
		{ density: 'default', scheme: 'light', width: 1100 },
		{ density: 'default', scheme: 'dark', width: 900 },
		{ density: 'compact', scheme: 'light', width: 1480 },
		{ density: 'touch', scheme: 'light', width: 1480 },
		{ contrast: true, density: 'default', scheme: 'light', width: 1480 },
		{ contrast: true, density: 'default', scheme: 'dark', width: 1480 },
	];

	// a few at once: each one waits for its page most of the time
	for (let at = 0; at < looks.length; at += 4)
		await Promise.all(looks.slice(at, at + 4).map(look));

	expect(results.length === looks.length, 'some look was not gone through');
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
