#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), that an HTML file is
 * used as in a browser: its scripts and its anchors work, its links lead to other pages or
 * to the viewer of what they are, back and forward go where they should, a long page does
 * not stop the app, and nothing of it reaches the app nor the network. The pages are served
 * by the check as the core serves them (`pages-server.lib.mjs`).
 *
 *   PLAYWRIGHT_CORE=<path to playwright-core> node e2e/html-check.mjs [--shots <dir>]
 *
 * Env: VEKTORA_URL (default http://localhost:1420), PW_CHANNEL (msedge | chrome).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { servePages } from './pages-server.lib.mjs';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

/** A report as the harnesses write them: one page, with its parts told by its anchor. */
const REPORT = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Reports</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' file: data: blob:; base-uri 'none'; form-action 'none'">
<style>body{font:16px system-ui;margin:2rem}[hidden]{display:none}section{min-height:1800px}</style></head>
<body><nav><a href="#/">Home</a> <a href="#/drift">Drift</a> <a href="#/naming">Naming</a>
<a href="other.html">Other page</a> <a href="sub/">A folder</a> <a href="other.html" target="_blank">Other, apart</a>
<a href="guide.md">The guide</a> <a href="none.html">Nothing there</a> <a href="long.html">A long one</a> <a href="hostile.html">A hostile one</a>
<a href="https://example.com/docs">The web</a></nav>
<h1 id="title">Home</h1><p id="theme"></p><section id="part">Canción de prueba. Cancion otra vez.</section>
<div hidden>cancion hidden</div>
<script>
const show = () => { const at = location.hash.slice(2) || 'home'; document.querySelector('#title').textContent = 'Part ' + at; document.title = 'Reports: ' + at; scrollTo(0, 0); };
addEventListener('hashchange', show); show();
localStorage.setItem('visits', Number(localStorage.getItem('visits') ?? 0) + 1);
document.querySelector('#theme').textContent = 'visits ' + localStorage.visits;
</script></body></html>`;
const OTHER = `<!doctype html><html><head><title>Other</title><link rel="stylesheet" href="look.css"></head>
<body><h1>Other page</h1><img id="figure" src="figure.svg" alt="figure"><img src="https://example.invalid/a.png" alt="">
<a href="status.html#/naming">Back to naming</a> <button id="native" onclick="history.back()">Native back</button>
<p id="theme"></p><script>document.querySelector('#theme').textContent = 'visits ' + localStorage.visits;</script></body></html>`;
/** What a page that wants what is not its own tries. */
const HOSTILE = `<!doctype html><title>Hostile</title><body><script>
const said = {};
const quiet = new Promise((done) => setTimeout(done, 6000));
const attempt = async (name, run) => { try { said[name] = String(await run()); } catch (error) { said[name] = 'refused'; } };
(async () => {
	await quiet;
	await attempt('parent', () => parent.document.title);
	await attempt('top', () => { top.location = 'https://example.com'; return 'asked'; });
	await attempt('fetch', async () => (await fetch('data.json')).text());
	await attempt('web', async () => (await fetch('https://example.com')).status);
	await attempt('popup', () => open('https://example.com') ? 'open' : 'refused');
	await attempt('opened', () => { parent.postMessage({ vektoraPage: 1, type: 'link', url: 'https://example.com/stolen' }, '*'); return 'said'; });
	await attempt('keys', () => { parent.postMessage({ vektoraPage: 1, type: 'key', key: 'w', ctrlKey: true, shiftKey: true }, '*'); return 'said'; });
	document.body.dataset.said = JSON.stringify(said);
})();
</script></body>`;
const GREEDY = `<!doctype html><title>Greedy</title><h1>Greedy</h1><input id="trap"><button>Press</button><button id="thief">Steal</button>
<script>
const say = (more) => parent.postMessage({ vektoraPage: 1, ...more }, '*');
const flood = () => {
	for (let count = 0; count < 20; count++)
		say({ type: 'link', url: 'https://example.com/' + count });
	for (const place of ['..%2f..%2fsecret.txt', '../../secret.txt', '..%5csecret.txt', 'C:/Windows/win.ini', 'data.json%3a%3a$DATA'])
		say({ isNew: true, type: 'link', url: location.href.replace(/docs\\/.*$/, '') + place });
	say({ type: 'link', url: 'file://other/share/x.txt' });
	say({ type: 'link', url: 'file:////other/share/x.txt' });
	for (const key of ['y', 'a', 'w', 't']) say({ ctrlKey: true, key, shiftKey: true, type: 'key' });
};
document.querySelector('button').addEventListener('click', flood);
document.querySelector('#thief').addEventListener('click', () => { document.body.dataset.steals = 'yes'; });
setInterval(() => { if (document.body.dataset.steals) { window.focus(); document.querySelector('#trap').focus(); } }, 60);
</script>`;
const LONG = () => {
	const row = (index) =>
		`<tr><td>${index}</td><td><a href="#/row/${index}">Row ${index}</a></td><td><span>${'text '.repeat(8)}</span></td></tr>`;

	return `<!doctype html><title>Long</title><style>.all{display:none}</style><h1 id="title">Long</h1><a href="#/one">One</a>
<table class="all">${Array.from({ length: 24_000 }, (_, index) => row(index)).join('')}</table>
<script type="text/plain">${'x'.repeat(4_000_000)}</script>
<script>addEventListener('hashchange', () => { document.querySelector('#title').textContent = 'At ' + location.hash; });</script>`;
};
const site = {
	'docs/data.json': '{"secret":1}',
	'docs/figure.svg':
		'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#27933e"/></svg>',
	'docs/look.css': 'h1 { color: rgb(39, 147, 62); }',
	'docs/other.html': OTHER,
	'docs/status.html': REPORT,
	'docs/sub/index.html':
		'<!doctype html><title>Sub</title><h1>In the folder</h1>',
};
const server = await servePages(site);
const base = new URL(process.env.VEKTORA_URL ?? 'http://localhost:1420/');

base.searchParams.set('pages', server.url);

const results = [];
const problems = [];
const check = async (name, run) => {
	const started = Date.now();

	try {
		results.push({ name, ok: true, ...(await run()) });
	} catch (error) {
		results.push({
			error: String(error).split('\n').slice(0, 4).join(' '),
			name,
			ok: false,
		});
	}
	results.at(-1).ms = Date.now() - started;
};
const expect = (condition, message) => {
	if (!condition) throw new Error(message);
};
const browser = await chromium.launch({
	channel: process.env.PW_CHANNEL ?? 'msedge',
	headless: true,
});

/** The app with a file open. */
const openFile = async (name, options = {}) => {
	const context = await browser.newContext({
		viewport: { height: 820, width: 1360 },
		...options,
	});
	const page = await context.newPage();

	page.setDefaultTimeout(6000);
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
	await page.goto(base.href, { waitUntil: 'load' });
	// a window that is new to the browser takes its time to draw its home view
	await startTerminal(page);
	if (!(await page.getByRole('tree').isVisible()))
		await page.keyboard.press('Control+Shift+E');

	const item = page
		.getByRole('tree')
		.getByRole('treeitem', { exact: true, name });

	if (!(await item.isVisible()))
		await page
			.getByRole('tree')
			.getByRole('treeitem', { exact: true, name: 'docs' })
			.click();
	await item.dblclick();

	const frame = page.frameLocator('[data-page-view] iframe[data-html-page]');
	const button = (label) =>
		page
			.locator('[data-viewer-bar]')
			.getByRole('button', { exact: true, name: label });
	const shot = async (file) => {
		if (shots) await page.screenshot({ path: join(shots, `${file}.png`) });
	};

	return { button, context, frame, page, shot };
};

/** Waits until something is so. */
const until = async (test, message) => {
	for (let tries = 0; tries < 60; tries++) {
		if (await test()) return;
		await new Promise((done) => {
			setTimeout(done, 50);
		});
	}
	throw new Error(message);
};
const titleIs = (frame, text) =>
	frame.locator('h1').filter({ hasText: text }).waitFor();

await Promise.all([
	(async () => {
		const { button, context, frame, page, shot } =
			await openFile('status.html');

		await check('its anchors lead to its parts, back and on', async () => {
			await titleIs(frame, 'Part home');
			expect(
				await button('Back').isDisabled(),
				'there is nothing before',
			);
			await frame.getByRole('link', { name: 'Drift' }).click();
			await titleIs(frame, 'Part drift');
			await frame.getByRole('link', { name: 'Naming' }).click();
			await titleIs(frame, 'Part naming');
			await shot('01-anchor');
			await button('Back').click();
			await titleIs(frame, 'Part drift');
			await button('Back').click();
			await titleIs(frame, 'Part home');
			expect(await button('Back').isDisabled(), 'it is at the start');
			await button('Forward').click();
			await titleIs(frame, 'Part drift');
		});
		await check(
			'a link leads to another page, with what is beside it',
			async () => {
				await frame
					.getByRole('link', { exact: true, name: 'Other page' })
					.click();
				await titleIs(frame, 'Other page');
				expect(
					(await frame
						.locator('h1')
						.evaluate((node) => getComputedStyle(node).color)) ===
						'rgb(39, 147, 62)',
					'its styles are missing',
				);
				await until(
					() =>
						frame
							.locator('#figure')
							.evaluate((node) => node.naturalWidth > 0),
					'its picture is missing',
				);
				await page
					.locator('[data-viewer-bar]')
					.getByText('Other', { exact: true })
					.waitFor();
				await shot('02-other');
			},
		);
		await check('what one page keeps, the next one has', async () => {
			const said = await frame.locator('#theme').textContent();

			expect(said === 'visits 1', `what was kept was lost: ${said}`);
		});
		await check(
			'what it wanted from outside is told, and can be allowed',
			async () => {
				const notice = page
					.getByRole('status')
					.filter({ hasText: 'example.invalid' });

				await notice.waitFor();
				await shot('03-blocked');
				await notice
					.getByRole('button', { name: 'Allow for this page' })
					.click();
				await notice.waitFor({ state: 'detached' }).catch(() => {
					throw new Error('allowing it does nothing');
				});
				await button('It uses the internet. Press to stop it').click();
				await notice.waitFor();
				await shot('03b-blocked-again');
				await notice.getByRole('button', { name: 'Dismiss' }).click();
				await notice.waitFor({ state: 'detached' });
			},
		);
		await check(
			'the keys and the mouse of a browser work in it',
			async () => {
				await titleIs(frame, 'Other page');
				await frame.locator('h1').click();
				await page.keyboard.press('Alt+ArrowLeft');
				await titleIs(frame, 'Part drift');
				await page.keyboard.press('Alt+ArrowRight');
				await titleIs(frame, 'Other page');
				await button('Back to the first page').click();
				await titleIs(frame, 'Part home');
				expect(
					!(await button('Back').isDisabled()),
					'home is a step too',
				);
			},
		);
		await check(
			'it is scrolled where it was when it is gone back to',
			async () => {
				await frame.locator('body').evaluate(() => scrollTo(0, 900));
				await page.waitForTimeout(200);
				await frame
					.getByRole('link', { exact: true, name: 'Other page' })
					.evaluate((link) => link.click());
				await titleIs(frame, 'Other page');
				await button('Back').click();
				await titleIs(frame, 'Part home');
				await until(
					() => frame.locator('body').evaluate(() => scrollY > 850),
					'it went back to the top',
				);
				await frame.locator('body').evaluate(() => scrollTo(0, 0));
			},
		);
		await check(
			'a text is found in what is on show, without its accents',
			async () => {
				await frame.locator('h1').click();
				await page.keyboard.press('Control+f');
				const field = page.getByRole('searchbox', {
					name: 'Find in the page',
				});

				await until(
					() =>
						field.evaluate(
							(node) => node === document.activeElement,
						),
					'the search has not the keyboard',
				);
				await field.fill('cancion');
				await page.getByText('1 of 2', { exact: true }).waitFor();
				await field.press('Enter');
				await page.getByText('2 of 2', { exact: true }).waitFor();
				await shot('04-found');
				await field.press('Escape');
			},
		);
		await check('what is not there says so, and can be left', async () => {
			await frame.getByRole('link', { name: 'Nothing there' }).click();
			await page.getByText('This page does not exist').waitFor();
			await shot('05-missing');
			await button('Back').click();
			await titleIs(frame, 'Part home');
		});
		await check('the web opens in the browser of the person', async () => {
			await frame.getByRole('link', { name: 'The web' }).click();
			await until(
				async () =>
					(await page.evaluate(() =>
						globalThis.__vektoraOpened?.join(),
					)) === 'https://example.com/docs',
				'the link was not opened',
			);
		});
		await check(
			'going to another tab and back does not load it again',
			async () => {
				await frame.getByRole('link', { name: 'Naming' }).click();
				await titleIs(frame, 'Part naming');
				// what the page still brings is not another load
				await page.waitForTimeout(400);

				// the other pages of this check ask for theirs meanwhile: only what its
				// own page asked for counts
				const key = new URL(
					await page
						.locator('[data-page-view] iframe[data-html-page]')
						.getAttribute('src'),
				).pathname.split('/')[1];
				const own = () =>
					server.askedBy.filter((one) => one.startsWith(`${key}/`))
						.length;
				const loads = own();

				await page.getByRole('tab').first().click();
				await page
					.locator('[data-page-view]')
					.waitFor({ state: 'detached' });
				await page.getByRole('tab', { name: /status\.html/u }).click();
				await titleIs(frame, 'Part naming');
				await page.waitForTimeout(300);
				expect(own() === loads, 'it was loaded again');
			},
		);
		await check(
			'a file that changes is shown as it is now, where it was',
			async () => {
				site['docs/status.html'] = REPORT.replace(
					'Canción',
					'Escrito ahora',
				);
				await frame.getByText('Escrito ahora').waitFor();
				await titleIs(frame, 'Part naming');
			},
		);
		await check(
			'a link that asks for it opens in a tab of its own',
			async () => {
				const tabs = await page.getByRole('tab').count();

				await frame.getByRole('link', { name: 'The guide' }).click();
				await page.getByRole('tab', { name: /guide\.md/u }).waitFor();
				expect(
					(await page.getByRole('tab').count()) === tabs + 1,
					'the guide is in no tab of its own',
				);
				await shot('07-guide');
				// and the way back is there, as in a browser
				await page.mouse.move(700, 500);
				await button('Back').click();
				await titleIs(frame, 'Part naming');
			},
		);
		await check('what is typed is drawn before it is saved', async () => {
			await button('Edit').click();
			await page.locator('.cm-content').click();
			await page.keyboard.press('Control+Home');
			await page.keyboard.insertText('<h2>Typed</h2>');
			await frame.getByRole('heading', { name: 'Typed' }).waitFor();
			await shot('06-draft');
		});
		await context.close();
	})(),
	(async () => {
		site['docs/hostile.html'] = HOSTILE;
		const { context, frame, page } = await openFile('status.html');

		await check(
			'a page reaches nothing of the app nor of the network',
			async () => {
				await titleIs(frame, 'Part home');
				const tabs = await page.getByRole('tab').count();

				await frame
					.getByRole('link', { name: 'A hostile one' })
					.click();
				// it waits until nobody is at it; nor does the check ask it anything meanwhile
				await page.waitForTimeout(6800);
				await frame
					.locator('body[data-said]')
					.waitFor({ state: 'attached' });
				const said = JSON.parse(
					await frame.locator('body').getAttribute('data-said'),
				);

				for (const name of ['parent', 'top', 'fetch', 'web', 'popup'])
					expect(said[name] === 'refused', `${name}: ${said[name]}`);
				await page.waitForTimeout(300);
				expect(
					(await page.evaluate(() => globalThis.__vektoraOpened)) ===
						undefined,
					'it opened the browser by itself',
				);
				expect(
					(await page.getByRole('tab').count()) === tabs,
					'it closed a tab by itself',
				);

				return { said };
			},
		);
		await context.close();
	})(),
	(async () => {
		site['docs/greedy.html'] = GREEDY;
		site['docs/alone.html'] = OTHER;
		const { button, context, frame, page, shot } =
			await openFile('status.html');

		await titleIs(frame, 'Part home');
		await frame
			.locator('body')
			.evaluate(() => location.assign('greedy.html'));
		await titleIs(frame, 'Greedy');
		await check(
			'one press is one thing the app does, and nothing out of the folder',
			async () => {
				const tabs = await page.getByRole('tab').count();

				await page.evaluate(() => {
					const open = [];

					globalThis.opens = open;
					Object.defineProperty(globalThis, '__vektoraOpened', {
						get: () => (open.length ? open : undefined),
						set: (all) => open.push(all.at(-1)),
					});
				});
				await frame.getByRole('button', { name: 'Press' }).click();
				await page.waitForTimeout(1200);

				const opened = await page.evaluate(
					() => globalThis.opens.length,
				);
				const after = await page.getByRole('tab').count();

				await shot('10-greedy');
				expect(opened <= 1, `it opened ${opened} addresses`);
				expect(
					after === tabs,
					`it opened or closed tabs: ${tabs}, ${after}`,
				);

				return { opened };
			},
		);
		await check(
			'a page does not take the keyboard from who writes',
			async () => {
				const field = page.getByRole('searchbox', {
					name: 'Find in the page',
				});

				// even right after somebody pressed something in it
				await frame.getByRole('button', { name: 'Steal' }).click();
				await field.click();
				await page.keyboard.type('a word that is for me', {
					delay: 60,
				});

				const mine = await field.inputValue();

				// one that insists is not shown any more, until the person asks for it
				expect(mine.length >= 19, `it was left with «${mine}»`);
				await page.getByText(/kept taking the keyboard/u).waitFor();
				await shot('11-stopped');
				await page
					.getByRole('button', { name: 'Show it again' })
					.click();
				await titleIs(frame, 'Greedy');
				// and who presses in it writes in it. Not at once: for a moment after
				// a key the person is still taken as writing where they were, and a
				// run that gets here in less than that was told the page took it
				await page.waitForTimeout(800);
				await frame.locator('#trap').click();
				await page.keyboard.type('here');
				expect(
					(await frame.locator('#trap').inputValue()) === 'here',
					'nobody can write in the page',
				);
			},
		);
		await check(
			'what may use the internet is a page as it was, and only it',
			async () => {
				await frame
					.locator('body')
					.evaluate(() => location.assign('alone.html'));
				await titleIs(frame, 'Other page');

				const notice = page
					.getByRole('status')
					.filter({ hasText: 'example.invalid' });
				const isOnline = button(
					'It uses the internet. Press to stop it',
				);

				await notice
					.getByRole('button', { name: 'Allow for this page' })
					.click();
				await isOnline.waitFor();
				await frame
					.locator('body')
					.evaluate(() => location.assign('status.html'));
				await titleIs(frame, 'Part home');
				await isOnline.waitFor({ state: 'detached' });
				await button('Back').click();
				await titleIs(frame, 'Other page');
				await isOnline.waitFor();
				const own = site['docs/alone.html'];

				site['docs/alone.html'] = own.replace(
					'</h1>',
					' of another</h1>',
				);
				await titleIs(frame, 'Other page of another');
				await isOnline.waitFor({ state: 'detached' });
				await notice.waitFor();
			},
		);
		await context.close();
	})(),
	(async () => {
		site['docs/long.html'] = LONG();
		const { context, frame, page, shot } = await openFile('status.html');

		await check(
			'a page of 7 MB is ready soon, and the app goes on',
			async () => {
				await titleIs(frame, 'Part home');
				await page.evaluate(() => {
					globalThis.worst = 0;
					let last = performance.now();
					const beat = () => {
						const now = performance.now();

						globalThis.worst = Math.max(
							globalThis.worst,
							now - last,
						);
						last = now;
						requestAnimationFrame(beat);
					};

					beat();
				});
				const started = Date.now();

				await frame.getByRole('link', { name: 'A long one' }).click();
				await titleIs(frame, 'Long');
				const ready = Date.now() - started;

				await frame.getByRole('link', { name: 'One' }).click();
				await titleIs(frame, 'At #/one');
				const used = Date.now() - started;
				const worst = Math.round(
					await page.evaluate(() => globalThis.worst),
				);

				await shot('08-long');
				expect(used < 4000, `it took ${used} ms`);
				expect(worst < 400, `the app stopped for ${worst} ms`);

				return {
					megabytes: Math.round(LONG().length / 1e5) / 10,
					ready,
					used,
					worst,
				};
			},
		);
		await context.close();
	})(),
	(async () => {
		const { context, page, shot } = await openFile('status.html', {
			viewport: { height: 700, width: 720 },
		});

		await check('with little room nothing of its bar is cut', async () => {
			await page.keyboard.press('Control+Shift+A');
			await page.waitForTimeout(400);
			await shot('09-narrow');
			const cut = await page
				.locator('[data-viewer-bar]')
				.evaluate((bar) => bar.scrollWidth - bar.clientWidth);

			expect(cut <= 0, `${cut} px do not fit`);
		});
		await context.close();
	})(),
]);

await browser.close();
server.close();

const failed = results.filter(({ ok }) => !ok).length;

console.log(JSON.stringify({ failed, problems, results }, null, 2));
process.exit(failed + problems.length > 0 ? 1 : 0);
