#!/usr/bin/env node
// @ts-check
/**
 * Checks, in the built app, the pages of the web it opens in a pane: that the view is
 * where its pane is, that a menu is seen over it, what a page may ask for, that a page
 * reaches nothing of the app, that it goes to another window whole, and that its session
 * is kept and deleted.
 *
 * The app is started by this script with settings of its own. The pages are of a server of
 * this machine, that is told by them what they find.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/browser-real-check.mjs [--shots <dir>]
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createSecure } from 'node:https';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);
const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9397);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (!exe) throw new Error('VEKTORA_EXE says which app is checked');
if (shots) mkdirSync(shots, { recursive: true });

const LOOK = fileURLToPath(new URL('window-look.ps1', import.meta.url));
const FILE = `vektora-check-${process.pid}.bin`;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
const check = async (name, run) => {
	try {
		results.push({ name, ok: true, ...(await run()) });
	} catch (error) {
		if (shots)
			await page
				?.screenshot({
					path: join(shots, `failed-${results.length}.png`),
				})
				.catch(() => undefined);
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
/** Waits for something to be so, and gives it. */
const until = async (what, find, ms = 15_000) => {
	for (const by = Date.now() + ms; ;) {
		const found = await find();

		if (found) return found;
		if (Date.now() > by) throw new Error(`it never came: ${what}`);
		await sleep(100);
	}
};

/** What the pages said, by what about; and what was asked of the server. */
const said = new Map();
const asked = [];
const TELL = `const tell = (about, what) => fetch('/said/' + about, { method: 'POST', body: JSON.stringify(what) });`;
const PAGES = {
	'/': `<title>First page</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Ccircle cx='8' cy='8' r='8' fill='red'/%3E%3C/svg%3E"><body style="margin:0;background:#1d6f42;color:#fff"><h1>First page</h1><script>${TELL}
const size = () => tell('size', { height: innerHeight, scale: devicePixelRatio, width: innerWidth });
addEventListener('resize', size); size();
addEventListener('keydown', ({ key }) => tell('key', key));
document.addEventListener('visibilitychange', () => tell('seen', document.visibilityState));
</script>`,
	'/second': `<title>Second page</title><h1>Second</h1>`,
	'/ask': `<title>Asks</title><script>${TELL}navigator.geolocation.getCurrentPosition(() => tell('place', 'given'), (error) => tell('place', error.code));</script>`,
	'/pops': `<title>Pops</title><script>${TELL}tell('popup', Boolean(open('/popped')));</script>`,
	'/away': `<title>Away</title><script>${TELL}location.href = 'vektora-check:something'; setTimeout(() => tell('away', 'still here'), 500);</script>`,
	'/reaches': `<title>Reaches</title><script>${TELL}(async () => {
const found = {};
found.tauri = typeof __TAURI_INTERNALS__; found.ipc = typeof globalThis.ipc;
found.host = String(globalThis.chrome?.webview?.hostObjects?.sync ? await Promise.race([Promise.resolve(chrome.webview.hostObjects.app).then((one) => one ? 'has' : 'none', () => 'none'), new Promise((done) => setTimeout(done, 1000, 'none'))]) : 'none');
for (const url of ['http://ipc.localhost/config_get', 'http://tauri.localhost/', 'file:///C:/Windows/win.ini'])
	found[url] = await fetch(url, { method: url.includes('ipc') ? 'POST' : 'GET', body: url.includes('ipc') ? '{}' : undefined }).then((answer) => 'reached ' + answer.status, () => 'refused');
try { chrome.webview.postMessage('{"cmd":"config_get"}'); found.message = 'sent'; } catch { found.message = 'refused'; }
tell('reaches', found);
})();</script>`,
	'/keeps': `<title>Keeps</title><script>${TELL}tell('kept', { cookie: document.cookie, store: localStorage.getItem('kept') });
document.cookie = 'kept=yes; max-age=9999'; localStorage.setItem('kept', 'yes');</script>`,
};
const answer = (request, response) => {
	const { pathname } = new URL(request.url, 'http://localhost');

	asked.push(pathname);
	if (pathname.startsWith('/said/')) {
		let body = '';

		request.on('data', (chunk) => (body += chunk));
		request.on('end', () => {
			const about = pathname.slice(6);

			said.set(about, [...(said.get(about) ?? []), JSON.parse(body)]);
			response.end();
		});

		return;
	}
	if (pathname === '/file') {
		response.setHeader(
			'Content-Disposition',
			`attachment; filename="${FILE}"`,
		);
		response.end('of the check');

		return;
	}
	response.statusCode = PAGES[pathname] ? 200 : 404;
	response.setHeader('Content-Type', 'text/html; charset=utf-8');
	response.end(`<!doctype html>${PAGES[pathname] ?? 'Nothing'}`);
};
const listen = (server) =>
	new Promise((done) =>
		server.listen(0, '127.0.0.1', () =>
			done(
				/** @type {import('node:net').AddressInfo} */ (server.address())
					.port,
			),
		),
	);
const server = createServer(answer);
const site = `http://127.0.0.1:${await listen(server)}`;
const root = mkdtempSync(join(tmpdir(), 'vektora-browser-'));
const configDir = join(root, 'config');
const last = (about) => said.get(about)?.at(-1);
/** A site whose certificate nobody gave, where there is something to make one with. */
const makeSecure = async () => {
	try {
		execFileSync(
			'openssl',
			[
				'req',
				'-x509',
				'-newkey',
				'rsa:2048',
				'-nodes',
				'-days',
				'2',
				'-subj',
				'/CN=localhost',
				'-keyout',
				'key.pem',
				'-out',
				'cert.pem',
			],
			{
				cwd: root,
				env: { ...process.env, MSYS_NO_PATHCONV: '1' },
				stdio: 'ignore',
			},
		);
	} catch {
		return null;
	}

	return createSecure(
		{
			cert: readFileSync(join(root, 'cert.pem')),
			key: readFileSync(join(root, 'key.pem')),
		},
		answer,
	);
};
const secure = await makeSecure();
const secureSite = secure && `https://127.0.0.1:${await listen(secure)}`;

mkdirSync(configDir);
writeFileSync(
	join(configDir, 'config.json'),
	JSON.stringify({
		// a key alone: one that can be sent to the page and to nothing else
		keybindings: { toggleGit: 'F8' },
		window: { openLinks: 'inside', railOffered: true },
	}),
);

let app;
let browser;
let page;
const start = async () => {
	app = spawn(exe, [root], {
		env: {
			...process.env,
			// the theme of the app is written in the folder of Claude: not in the one of the person
			CLAUDE_CONFIG_DIR: join(configDir, 'claude'),
			VEKTORA_CONFIG_DIR: configDir,
			WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
		},
		stdio: 'ignore',
	});
	browser = undefined;
	for (let tries = 0; !browser; tries += 1)
		try {
			browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
		} catch (error) {
			if (tries > 60) throw error;

			await sleep(300);
		}
	page = await until('the window', () =>
		browser
			.contexts()
			.flatMap((context) => context.pages())
			.find((one) => !one.url().startsWith('devtools://')),
	);
	page.setDefaultTimeout(15_000);
	await page
		.getByRole('heading', { level: 1, name: 'Vektora' })
		.or(page.getByRole('tab'))
		.first()
		.waitFor();
	await sleep(1500);
};
const stop = async () => {
	await browser?.close().catch(() => undefined);
	try {
		execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], {
			stdio: 'ignore',
		});
	} catch {
		// it ended by itself
	}
	await sleep(1500);
};
const look = (...more) =>
	JSON.parse(
		execFileSync(
			'pwsh',
			['-NoProfile', '-File', LOOK, '-Process', String(app.pid), ...more],
			{ encoding: 'utf8' },
		) || '[]',
	);
const shot = (name) => shots && look('-Shot', join(shots, name));
const seen = () => look().filter(({ isSeen }) => isSeen);
const address = () => page.getByRole('textbox', { name: 'Address' });
const ofPage = (name) =>
	page
		.locator('div:has(> [data-page-host])')
		.getByRole('button', { exact: true, name });
const go = async (path) => {
	await address().fill(path.includes('://') ? path : `${site}${path}`);
	await address().press('Enter');
};
/** Where the pane has its page, in the pixels of the screen. */
const paneBox = () =>
	page.evaluate(() => {
		const box = document
			.querySelector('[data-page-host]')
			.getBoundingClientRect();
		const scale = devicePixelRatio;

		return {
			height: Math.round(box.height * scale),
			width: Math.round(box.width * scale),
			x: Math.round(box.x * scale),
			y: Math.round(box.y * scale),
		};
	});
const isNear = (one, other) =>
	['x', 'y', 'width', 'height'].every(
		(side) => Math.abs(one[side] - other[side]) <= 2,
	);

try {
	await start();
	await check('a page is opened where its pane is', async () => {
		await page.keyboard.press('Control+Shift+P');
		await page
			.getByRole('combobox', { name: 'Search' })
			.fill('>Open a web page');
		await page
			.getByRole('option', { name: /web page/u })
			.first()
			.waitFor();
		await page.keyboard.press('Enter');
		await address().waitFor();
		await shot('0-empty');
		await go('/');
		await page.getByRole('tab', { name: /First page/u }).waitFor();
		await sleep(700);

		const [view, ...others] = seen();
		const box = await paneBox();

		shot('1-page');
		expect(view && others.length === 0, `${others.length + 1} are seen`);
		expect(isNear(view, box), JSON.stringify({ box, view }));
		const { height, scale, width } = last('size');

		expect(
			Math.abs(width * scale - box.width) <= 2 &&
				Math.abs(height * scale - box.height) <= 2,
			JSON.stringify({ box, height, scale, width }),
		);
	});
	await check('it follows its pane', async () => {
		await page.keyboard.press('Control+B');
		await sleep(900);

		const [view] = seen();
		const box = await paneBox();

		expect(view && isNear(view, box), JSON.stringify({ box, view }));
		await page.keyboard.press('Control+B');
		await sleep(700);
	});
	await check('a menu is seen over it, and it comes back', async () => {
		await page.getByRole('button', { name: 'More of this page' }).click();
		await page.getByRole('menu').waitFor();
		await until('the picture', () =>
			page.locator('[data-page-host] img').count(),
		);
		await until('the page away', () => seen().length === 0);
		shot('2-menu');
		await page.keyboard.press('Escape');
		await until('the page back', () => seen().length === 1);
		expect(
			(await page.locator('[data-page-host] img').count()) === 0,
			'the picture stays',
		);
	});
	await check('a tab that is not on show hides it', async () => {
		await page.getByRole('tab').first().click();
		await until('the page away', () => seen().length === 0);
		await page.getByRole('tab', { name: /First page/u }).click();
		await until('the page back', () => seen().length === 1);
	});
	await check('it goes back and forward', async () => {
		await go('/second');
		await page.getByRole('tab', { name: /Second page/u }).waitFor();
		await ofPage('Back').click();
		await page.getByRole('tab', { name: /First page/u }).waitFor();
		await ofPage('Forward').click();
		await page.getByRole('tab', { name: /Second page/u }).waitFor();
	});
	await check('a key of the app is heard over it', async () => {
		await go('/');
		await page.getByRole('tab', { name: /First page/u }).waitFor();
		await sleep(500);

		const before = await page
			.locator('[data-open] [data-view="git"]')
			.count();

		// F8 is of the app here; F7 is of the page
		look('-Key', '118');
		await until('F7 in the page', () => last('key') === 'F7');
		look('-Key', '119');
		await until(
			'F8 in the app',
			async () =>
				(await page
					.locator('[data-open] [data-view="git"]')
					.count()) !== before,
		);
		expect(last('key') === 'F7', `the page heard ${last('key')}`);
	});
	await check('what it asks for is asked to the person', async () => {
		await go('/ask');
		await page.getByText(/asks for where you are/u).waitFor();
		await sleep(400);
		shot('3-ask');
		expect(!said.has('place'), 'it was answered by itself');
		await page.getByRole('button', { name: 'Do not allow' }).click();
		expect(
			(await until('its answer', () => last('place'))) === 1,
			String(last('place')),
		);
	});
	await check('a window it opens by itself is not opened', async () => {
		await go('/pops');
		await until('its try', () => said.has('popup'));
		await sleep(700);
		expect(!asked.includes('/popped'), 'it was opened');
	});
	await check('a program of the system is not opened by it', async () => {
		await go('/away');
		await until('the page', () => last('away'));
	});
	await check('a file is downloaded only when it is allowed', async () => {
		const path = join(homedir(), 'Downloads', FILE);

		try {
			await go('/file');
			await page.getByText(new RegExp(FILE, 'u')).waitFor();
			await page.getByRole('button', { name: 'Do not allow' }).click();
			await sleep(800);
			expect(!existsSync(path), 'it was downloaded');
			await go('/file');
			await page.getByRole('button', { name: 'Download' }).click();
			await until('the file', () => existsSync(path));
		} finally {
			rmSync(path, { force: true });
		}
	});
	await check('it reaches nothing of the app', async () => {
		await go('/reaches');

		const found = await until('what it found', () => last('reaches'));

		expect(
			found.tauri === 'undefined' &&
				found.ipc === 'undefined' &&
				found.host === 'none' &&
				!Object.values(found).some((one) => one.startsWith('reached')),
			JSON.stringify(found),
		);

		return { found };
	});
	if (secureSite)
		await check(
			'a certificate that is not valid is not shown',
			async () => {
				const before = asked.length;

				await go(`${secureSite}/second`);
				await page
					.getByText(/certificate of this site is not valid/u)
					.waitFor();
				shot('4-certificate');
				expect(asked.length === before, 'the site was asked');
				expect(
					seen().length === 0,
					'the page of the browser is over it',
				);
			},
		);
	await check('one that does not answer says so', async () => {
		const free = createServer();
		const dead = await listen(free);

		await new Promise((done) => free.close(done));
		await go(`http://127.0.0.1:${dead}/`);
		await page.getByText('Could not connect to the site.').waitFor();
		await go('/');
		await page.getByRole('tab', { name: /First page/u }).waitFor();
		await until('the page back', () => seen().length === 1);
	});
	await check('it goes to another window as it is', async () => {
		const times = asked.filter((one) => one === '/').length;
		const [{ top }] = seen();

		await page
			.getByRole('tab', { name: /First page/u })
			.click({ button: 'right' });
		await page.getByRole('menuitem', { name: 'Move to' }).hover();
		await page.getByRole('menuitem', { name: /new window/iu }).click();

		const view = await until(
			'the page in the other window',
			() => seen().find((one) => one.top !== top),
			25_000,
		);

		// longer than what a page with no pane is waited for
		await sleep(3000);
		shot('5-window');
		expect(
			seen().some((one) => one.view === view.view),
			'it was closed on its way',
		);
		expect(
			asked.filter((one) => one === '/').length === times,
			'it was loaded again',
		);

		const other = await until('the other window', () =>
			browser
				.contexts()
				.flatMap((context) => context.pages())
				.find(
					(one) =>
						one !== page && !one.url().startsWith('devtools://'),
				),
		);

		await other.getByRole('textbox', { name: 'Address' }).waitFor();
		await other
			.getByRole('textbox', { name: 'Address' })
			.fill(`${site}/keeps`);
		await other.getByRole('textbox', { name: 'Address' }).press('Enter');
		await until('what it keeps', () => last('kept'));
		expect(last('kept').store === null, 'it kept something from before');
		// its tab closed, its page is let go
		await other
			.getByRole('tab', { name: /Keeps/u })
			.click({ button: 'middle' });
		await until('the page gone', () => look().length === 0);
	});
	await check('its session is kept, and is deleted when asked', async () => {
		await sleep(1500);
		await stop();
		said.delete('kept');
		await start();
		const open = async () => {
			await page.evaluate(() => undefined);
			await page.keyboard.press('Control+Shift+P');
			await page
				.getByRole('combobox', { name: 'Search' })
				.fill('>Open a web page');
			await page
				.getByRole('option', { name: /web page/u })
				.first()
				.waitFor();
			await page.keyboard.press('Enter');
			await address().waitFor();
		};

		await open();
		await go('/keeps');
		await until('what it keeps', () => last('kept'));
		expect(
			last('kept').store === 'yes' &&
				last('kept').cookie.includes('kept'),
			JSON.stringify(last('kept')),
		);
		await page.getByRole('button', { name: 'More of this page' }).click();
		await page.getByRole('menuitem', { name: /browsing data/u }).click();
		await page.getByRole('button', { exact: true, name: 'Delete' }).click();
		await page.getByText('The browsing data was deleted.').waitFor();
		// until the dialog is gone, it has the keys
		await page.locator('dialog[open]').waitFor({ state: 'detached' });
		shot('6-deleted');
		said.delete('kept');
		await go('/keeps');
		await until('what it keeps', () => last('kept'));
		expect(
			last('kept').store === null && last('kept').cookie === '',
			JSON.stringify(last('kept')),
		);
	});
	await check('it is where it was when the app starts again', async () => {
		await sleep(2500);
		await stop();
		await start();
		await page.getByRole('tab', { name: /Keeps/u }).click();
		await until('the page', () => seen().length === 1);
	});
} finally {
	await stop();
	server.close();
	secure?.close();
	try {
		rmSync(root, {
			force: true,
			maxRetries: 5,
			recursive: true,
			retryDelay: 400,
		});
	} catch {
		// the web view may hold its files a moment more
	}
}

console.log(JSON.stringify(results, null, 2));
process.exit(results.every(({ ok }) => ok) ? 0 : 1);
