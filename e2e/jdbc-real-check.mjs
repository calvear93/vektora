// @ts-check
/**
 * Checks, in the built app, a database that is reached by its JDBC driver: the driver is
 * downloaded from Maven Central by the app, checked and run with the Java of this machine.
 * The database is one of H2 that only lives in the memory of that driver. It needs a
 * network, and a Java 8 or later.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/jdbc-real-check.mjs [--shots <dir>]
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9377);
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
const withApp = async (seed, run, configDir) => {
	if (seed)
		writeFileSync(join(configDir, 'config.json'), JSON.stringify(seed));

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

		page.setDefaultTimeout(12_000);
		await page
			.getByRole('heading', { level: 1, name: 'Vektora' })
			.or(page.getByRole('tab'))
			.first()
			.waitFor();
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
		await check('no Java is left once the app ends', async () => {
			expect(javas() === 0, `there are ${javas()}`);
		});
		// the web view lets go of its files a moment after it ends
		rmSync(configDir, {
			force: true,
			maxRetries: 10,
			recursive: true,
			retryDelay: 400,
		});
	}
};

const shot = async (page, name) => {
	if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
};

const configDir = mkdtempSync(join(tmpdir(), 'vektora-jdbc-config-'));

/** How many programs of Java run with the bridge of this app, in its folder of the check. */
const javas = () =>
	process.platform === 'win32'
		? Number(
				execFileSync('powershell', [
					'-NoProfile',
					'-Command',
					`@(Get-CimInstance Win32_Process -Filter "Name='java.exe'" | Where-Object { $_.CommandLine -like '*${configDir.split('\\').at(-1)}*' }).Count`,
				]).toString(),
			)
		: 0;

await withApp(
	{ window: { railOffered: true } },
	async (page) => {
		const form = page.getByRole('dialog', { name: 'New connection' });
		const card = form
			.getByRole('status')
			.filter({ has: page.locator('h4') });
		const tree = page.getByRole('tree', { name: 'Databases' });

		await sleep(2000);

		await check('it says that the driver is missing', async () => {
			await page.keyboard.press('Control+Shift+X');
			await page
				.getByRole('button', { name: 'New connection' })
				.first()
				.click();
			await form
				.getByRole('radio', { name: 'JDBC' })
				.check({ force: true });
			await form
				.locator('#connection-jdbcDriver')
				.selectOption({ label: 'H2' });
			await form.getByLabel('JDBC address').fill('jdbc:h2:mem:shop');
			await form
				.getByRole('button', { name: 'Test the connection' })
				.click();
			await card.getByText('The JDBC driver is missing').waitFor();
		});

		await check('it is downloaded, checked and used', async () => {
			const start = Date.now();
			const download = page.getByRole('dialog', {
				name: 'JDBC driver of H2',
			});

			await card
				.getByRole('button', { name: 'Download the driver' })
				.click();
			await shot(page, 'versions');
			await download
				.getByRole('button', { name: 'Download and use' })
				.click();
			await card.getByText('Connected', { exact: true }).waitFor();
			await card.getByText('Technical detail').click();
			await card.getByText(/H2 .*\(JDBC: H2 JDBC Driver/u).waitFor();
			await shot(page, 'connected');

			return { ms: Date.now() - start };
		});

		await check('its schemas are in the tree', async () => {
			await card.getByRole('button', { name: 'Save and open' }).click();
			await form.waitFor({ state: 'detached' });
			await tree.getByRole('treeitem', { name: /^PUBLIC/u }).waitFor();
			expect(
				(await tree.getByText('INFORMATION_SCHEMA').count()) === 0,
				'the schemas of the system are on show',
			);
			expect(javas() > 0, 'no Java runs');
			await shot(page, 'tree');
		});

		await check('a query brings its values as they are', async () => {
			await tree
				.getByRole('treeitem', { name: /^JDBC/u })
				.click({ button: 'right' });
			await page.getByRole('menuitem', { name: 'New query' }).click();
			await page
				.getByRole('textbox', { exact: true, name: 'Query' })
				.click();
			await page.keyboard.insertText(
				"SELECT 9007199254740993 AS big, 'Ñuñoa' AS city, CAST(10.50 AS DECIMAL(9, 2)) AS price, CAST(NULL AS INT) AS none",
			);
			await page.keyboard.press('Control+Enter');

			const grid = page.getByRole('grid', { name: 'Rows of the result' });

			for (const text of ['9007199254740993', 'Ñuñoa', '10.50', 'NULL'])
				await grid.getByText(text, { exact: true }).waitFor();
			await shot(page, 'rows');
		});

		await check('one that reads only is not written', async () => {
			await page
				.getByRole('textbox', { exact: true, name: 'Query' })
				.click();
			await page.keyboard.press('Control+a');
			await page.keyboard.insertText('CREATE TABLE a (id INT)');
			await page.keyboard.press('Control+Enter');
			await page
				.getByText(/only reads|read only/iu)
				.first()
				.waitFor();
			await shot(page, 'refused');
		});
	},
	configDir,
);

console.log(JSON.stringify({ results }, null, 2));
if (results.some(({ ok }) => !ok)) process.exit(1);
