// @ts-check
/**
 * Checks, in the built app, an image pasted into a real terminal: with an image in
 * the clipboard of the system, pasting (with the keys, and from the menu) types the
 * path of a file the app kept, which is that image, in a folder of its own; and
 * nothing is typed with the setting off.
 *
 * The app is started by this script, with settings of its own. The clipboard of the
 * system is used: what it held (text, an image or files) is put back at the end.
 * Nothing spends tokens: no AI tool is run.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/paste-real-check.mjs [--shots <dir>]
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
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9344);
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (!exe) throw new Error('VEKTORA_EXE says which app is checked');
if (shots) mkdirSync(shots, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
const check = async (name, run) => {
	try {
		results.push({ name, ok: true, ...(await run()) });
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

/** Runs the app on settings of its own, and what is asked of its page. */
const withApp = async (window, run) => {
	const configDir = mkdtempSync(join(tmpdir(), 'vektora-look-'));

	writeFileSync(
		join(configDir, 'config.json'),
		JSON.stringify({
			terminal: window,
		}),
	);

	const app = spawn(exe, [], {
		env: {
			...process.env,
			// the theme of the app is written in the folder of Claude: not in the one of the person
			CLAUDE_CONFIG_DIR: join(configDir, 'claude'),
			VEKTORA_CONFIG_DIR: configDir,
			WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
		},
		stdio: 'ignore',
	});
	let browser;

	try {
		for (let tries = 0; !browser; tries += 1)
			try {
				browser = await chromium.connectOverCDP(
					`http://127.0.0.1:${port}`,
				);
			} catch (error) {
				if (tries > 40) throw error;

				await sleep(500);
			}

		const page = browser
			.contexts()
			.flatMap((context) => context.pages())
			.find((candidate) => !candidate.url().startsWith('devtools://'));

		page.setDefaultTimeout(40_000);
		await startTerminal(page);
		await run(page);
	} finally {
		await browser?.close().catch(() => undefined);
		if (process.platform === 'win32')
			try {
				execFileSync(
					'taskkill',
					['/pid', String(app.pid), '/t', '/f'],
					{
						stdio: 'ignore',
					},
				);
			} catch {
				// it had ended already
			}
		else app.kill();
		await sleep(1500);
		// the web view lets go of its files a moment after it ends
		rmSync(configDir, {
			force: true,
			maxRetries: 10,
			recursive: true,
			retryDelay: 400,
		});
	}
};

const scratch = mkdtempSync(join(tmpdir(), 'vektora-clip-'));
const powershell = (script) =>
	execFileSync('powershell', ['-NoProfile', '-STA', '-Command', script], {
		encoding: 'utf8',
	}).trim();
const FORMS = 'Add-Type -AssemblyName System.Windows.Forms, System.Drawing;';
const kept = join(scratch, 'kept');

/** Keeps what the clipboard of the system holds, to put it back. */
const keepClipboard = () =>
	powershell(`${FORMS}
		$c = [System.Windows.Forms.Clipboard]
		if ($c::ContainsText()) { [IO.File]::WriteAllText('${kept}.txt', $c::GetText()); 'text' }
		elseif ($c::ContainsImage()) { $c::GetImage().Save('${kept}.png'); 'image' }
		elseif ($c::ContainsFileDropList()) { [IO.File]::WriteAllLines('${kept}.lst', [string[]]$c::GetFileDropList()); 'files' }
		else { 'empty' }`);
const restoreClipboard = (kind) =>
	powershell(`${FORMS}
		$c = [System.Windows.Forms.Clipboard]
		switch ('${kind}') {
			'text' { $c::SetText([IO.File]::ReadAllText('${kept}.txt')) }
			'image' { $c::SetImage([System.Drawing.Image]::FromFile('${kept}.png')) }
			'files' { $l = New-Object System.Collections.Specialized.StringCollection; [IO.File]::ReadAllLines('${kept}.lst') | ForEach-Object { [void]$l.Add($_) }; $c::SetFileDropList($l) }
			default { $c::Clear() }
		}`);
/** Puts an image of a size no other has in the clipboard: 37 by 23, one colour. */
const copyImage = () =>
	powershell(`${FORMS}
		$b = New-Object System.Drawing.Bitmap 37, 23
		[System.Drawing.Graphics]::FromImage($b).Clear([System.Drawing.Color]::FromArgb(255, 63, 109, 240))
		[System.Windows.Forms.Clipboard]::SetImage($b)`);
/** The width and the height of a PNG, read from its header. */
const sizeOf = (bytes) => ({
	height: bytes.readUInt32BE(20),
	isPng: bytes.subarray(1, 4).toString('latin1') === 'PNG',
	width: bytes.readUInt32BE(16),
});
const shot = async (page, name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};
/** What the terminal that is looked at holds, its rows joined: a path may wrap. */
const typed = (page) =>
	page
		.locator('[data-pane-frame]:visible .xterm-rows > div')
		.evaluateAll((rows) => rows.map((row) => row.textContent).join(''));
const PATH = /[a-z]:\\[^"<>|?*\s]*?vektora\\paste\\paste-[\d-]+\.png/giu;
const pathsOf = async (page) => (await typed(page)).match(PATH) ?? [];
const held = keepClipboard();

try {
	await withApp({}, async (page) => {
		const terminal = page.locator('[data-pane-frame]:visible .xterm');

		await terminal.click();
		await sleep(2500);

		await check(
			'files copied in the file manager are typed as their paths',
			async () => {
				const file = join(scratch, 'Ficha clínica.txt');

				writeFileSync(file, 'x');
				powershell(`${FORMS}
					$l = New-Object System.Collections.Specialized.StringCollection
					[void]$l.Add('${file}')
					[System.Windows.Forms.Clipboard]::SetFileDropList($l)`);
				await terminal.click();
				await page.keyboard.press('Control+V');
				await page.waitForFunction(
					() =>
						[...document.querySelectorAll('.xterm-rows > div')]
							.map((row) => row.textContent)
							.join('')
							.replaceAll('\u00A0', ' ')
							.includes('Ficha clínica.txt'),
					null,
					{ timeout: 20_000 },
				);
				await shot(page, 'paste-00-files');
				// nothing of it is left to run
				await page.keyboard.press('Control+C');
				await sleep(500);
			},
		);
		await check(
			'an image pasted with the keys is typed as its path',
			async () => {
				copyImage();
				await terminal.click();
				await page.keyboard.press('Control+V');
				await page.waitForFunction(
					() =>
						[...document.querySelectorAll('.xterm-rows > div')]
							.map((row) => row.textContent)
							.join('')
							.includes('paste-'),
					null,
					{ timeout: 20_000 },
				);
				await sleep(500);
				await shot(page, 'paste-01-keys');

				const [path] = await pathsOf(page);

				expect(
					path,
					`no path was typed: ${(await typed(page)).slice(-300)}`,
				);
				expect(existsSync(path), `nothing is at ${path}`);

				const size = sizeOf(readFileSync(path));

				expect(
					size.isPng && size.width === 37 && size.height === 23,
					`it is not the image that was copied: ${JSON.stringify(size)}`,
				);
				// with the person's own files, not in the folder every program writes to
				expect(
					!path.toLowerCase().startsWith(tmpdir().toLowerCase()),
					`it is kept in the shared temporary folder: ${path}`,
				);

				return { path };
			},
		);

		await check('and so is one pasted from the menu', async () => {
			const before = (await pathsOf(page)).length;

			copyImage();
			await terminal.click({ button: 'right' });
			await page.getByRole('menuitem', { name: 'Paste' }).click();
			await page.waitForFunction(
				(count) =>
					([...document.querySelectorAll('.xterm-rows > div')]
						.map((row) => row.textContent)
						.join('')
						.match(/paste-[\d-]+\.png/gu)?.length ?? 0) > count,
				before,
				{ timeout: 20_000 },
			);

			const paths = await pathsOf(page);

			expect(
				new Set(paths).size === paths.length &&
					existsSync(paths.at(-1)),
				`the second image was not kept apart: ${JSON.stringify(paths)}`,
			);

			return {};
		});

		await check('text is still pasted as text', async () => {
			await page.keyboard.press('Control+C');
			powershell(
				`${FORMS} [System.Windows.Forms.Clipboard]::SetText('plain-words-here')`,
			);
			await terminal.click();
			await page.keyboard.press('Control+V');
			await page.waitForFunction(
				() =>
					[...document.querySelectorAll('.xterm-rows > div')].some(
						(row) => row.textContent.includes('plain-words-here'),
					),
				null,
				{ timeout: 20_000 },
			);

			return {};
		});
	});

	await withApp({ pasteImages: false }, async (page) => {
		await check(
			'with the setting off, nothing is typed for an image',
			async () => {
				const terminal = page.locator(
					'[data-pane-frame]:visible .xterm',
				);

				await terminal.click();
				await sleep(2500);
				copyImage();
				await page.keyboard.press('Control+V');
				await sleep(2000);
				expect((await pathsOf(page)).length === 0, 'a path was typed');

				return {};
			},
		);
	});
} finally {
	restoreClipboard(held);
	rmSync(scratch, { force: true, recursive: true });
}

const failed = results.filter(({ ok }) => !ok).length;

console.log(JSON.stringify({ clipboard: held, failed, results }, null, 2));
process.exitCode = failed === 0 ? 0 : 1;
