/**
 * Checks the secrets of the real app, over CDP: a secret kept in the credential store
 * of the system, a request made through the broker from a terminal of the app and
 * from the program itself, and the value in none of what comes back.
 *
 * The app is started first, with its web view listening:
 *
 *   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 \
 *   VEKTORA_CONFIG_DIR=<a folder for this check> vektora.exe
 *
 *   VEKTORA_EXE=<vektora.exe> VEKTORA_CONFIG_DIR=<the same folder> node e2e/secrets-check.mjs
 *
 * The secret is called VEKTORA_CHECK_SECRET and is deleted at the end.
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { goToSetting, leaveSettings, startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const endpoint = process.env.VEKTORA_CDP ?? 'http://127.0.0.1:9333';
const exe = process.env.VEKTORA_EXE;
const configDir = process.env.VEKTORA_CONFIG_DIR;
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];
const NAME = 'VEKTORA_CHECK_SECRET';
const TOKEN = `tok_${Date.now()}_a1b2c3d4`;
const VALUE = `chk_${Date.now()}_9f8e7d6c`;

if (!exe || !configDir)
	throw new Error(
		'VEKTORA_EXE and VEKTORA_CONFIG_DIR say which app is checked',
	);
if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];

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

// a server of this machine that answers each request with the request itself
const seen = [];
const server = createServer((request, response) => {
	let body = '';

	request.on('data', (chunk) => (body += chunk));
	request.on('end', () => {
		seen.push({ body, headers: request.headers, url: request.url });
		response.setHeader('content-type', 'application/json');

		if (request.url === '/token')
			return response.end(
				JSON.stringify({ access_token: TOKEN, expires_in: 3600 }),
			);

		response.end(
			JSON.stringify({
				body,
				headers: request.headers,
				url: request.url,
			}),
		);
	});
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

const origin = `http://127.0.0.1:${server.address().port}`;
// not awaited in place: the server above answers from this same process
const vektora = (dir, words) =>
	new Promise((resolve) => {
		const child = spawn(exe, words, {
			env: { ...process.env, CLAUDE_CONFIG_DIR: join(dir, 'claude'), VEKTORA_CONFIG_DIR: dir },
		});
		let stdout = '';
		let stderr = '';

		child.stdout.on('data', (chunk) => (stdout += chunk));
		child.stderr.on('data', (chunk) => (stderr += chunk));
		child.on('close', (status) => resolve({ status, stderr, stdout }));
	});

const cliIn = (dir, ...args) => vektora(dir, ['http', ...args]);
const cli = (...args) => cliIn(configDir, ...args);

const browser = await chromium.connectOverCDP(endpoint);

try {
	const page = browser
		.contexts()
		.flatMap((context) => context.pages())
		.find((candidate) => !candidate.url().startsWith('devtools://'));

	await startTerminal(page);
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};

	page.setDefaultTimeout(15_000);

	// the settings, on the values and the secrets, whatever was open before
	const openSecrets = async () => {
		const dialog = page.getByRole('dialog', { name: 'Settings' });

		if (!(await dialog.isVisible()))
			await page
				.getByRole('button', { exact: true, name: 'Settings' })
				.click();

		await goToSetting(dialog, 'variables/secrets');

		return dialog;
	};

	// closed by its own button, once a question asked over it is gone
	const closeSettings = async (dialog) => {
		await page.getByRole('alertdialog').waitFor({ state: 'hidden' });
		await leaveSettings(page);
		await dialog.waitFor({ state: 'hidden' });
	};
	const client = page.locator('[data-api-client]').last();
	/** Sees the file of the request as text, to write in it. */
	const seeText = async () => {
		await client
			.getByRole('button', { exact: true, name: 'More of this request' })
			.click();
		await page
			.getByRole('menuitem', { name: 'See the text of the file' })
			.click();
		await page
			.getByRole('textbox', { name: /^Text of / })
			.last()
			.click();
	};
	const seeForm = () =>
		client
			.getByRole('tablist', { name: 'API client' })
			.getByRole('tab')
			.first()
			.click();
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));

	await check(
		'a secret is kept in the store of the system, not in a file',
		async () => {
			await page.getByRole('tab').first().waitFor();
			await page
				.getByRole('button', { exact: true, name: 'Settings' })
				.click();

			const dialog = page.getByRole('dialog', { name: 'Settings' });

			await goToSetting(dialog, 'variables/secrets');
			await dialog.getByRole('button', { name: 'Add secret' }).click();

			const form = page.getByRole('dialog', { name: 'New secret' });

			await form.getByLabel('Name').fill(NAME);
			await form.getByLabel('Value').fill(VALUE);
			await form.getByLabel('Allowed hosts').fill('127.0.0.1');
			await form.getByRole('button', { name: 'Save' }).click();
			await form.waitFor({ state: 'hidden' });
			await dialog.getByText(NAME, { exact: true }).waitFor();
			await shot('secret-01-kept');

			if ((await page.content()).includes(VALUE))
				throw new Error('the value is in the page');

			const file = join(configDir, 'secrets.json');

			if (!existsSync(file))
				throw new Error('secrets.json was not written');

			const text = readFileSync(file, 'utf8');

			if (text.includes(VALUE))
				throw new Error('the value is in secrets.json');
			if (!text.includes(NAME))
				throw new Error('the name is not in secrets.json');

			await closeSettings(dialog);

			// the system has it, under the name of the app
			const stored = execFileSync('cmdkey', ['/list']).toString();

			return { inCredentialManager: stored.includes(NAME) };
		},
	);

	await check(
		'the program makes the request, and answers without the value',
		async () => {
			seen.length = 0;

			const done = await cli(
				'POST',
				`${origin}/echo?who={{who}}`,
				'-H',
				`Authorization: Bearer {{secret:${NAME}}}`,
				'-d',
				`{"token":"{{secret:${NAME}}}"}`,
				'--var',
				'who=me',
			);
			const out = `${done.stdout}${done.stderr}`;

			if (done.status !== 0)
				throw new Error(`it ended with ${done.status}: ${out}`);
			if (seen[0]?.headers.authorization !== `Bearer ${VALUE}`)
				throw new Error('the server did not get the secret');
			if (!seen[0].body.includes(VALUE))
				throw new Error('the body did not carry the secret');
			if (out.includes(VALUE))
				throw new Error('the value is in what was printed');
			if (
				!out.includes(`[secret:${NAME}]`) ||
				!out.startsWith('HTTP 200')
			)
				throw new Error(
					`what was printed is not the answer: ${out.slice(0, 200)}`,
				);

			return { printed: out.split('\n')[0] };
		},
	);

	await check(
		'a request takes the values of its environment: the one in use, or the one named',
		async () => {
			// settings of their own, so that the ones of the app are left alone
			const dir = join(configDir, 'environments-check');
			const environment = (name, stage) => ({
				name,
				variables: {
					host: `127.0.0.1:${server.address().port}`,
					stage,
				},
			});

			mkdirSync(dir, { recursive: true });
			writeFileSync(
				join(dir, 'config.json'),
				JSON.stringify({
					http: {
						activeEnvironment: 'dev',
						environments: [
							environment('dev', 'one'),
							environment('qa', 'two'),
						],
					},
				}),
			);

			const ask = (...more) =>
				cliIn(dir, 'GET', 'http://{{host}}/at/{{stage}}', ...more);

			seen.length = 0;

			const inUse = await ask();
			const named = await ask('--env', 'qa');
			const own = await ask('--env', 'qa', '--var', 'stage=mine');
			const missing = await ask('--env', 'prod');

			for (const done of [inUse, named, own])
				if (done.status !== 0)
					throw new Error(
						`it ended with ${done.status}: ${done.stderr}`,
					);

			const asked = seen.map(({ url }) => url).join(' ');

			if (asked !== '/at/one /at/two /at/mine')
				throw new Error(`the server was asked ${asked}`);
			if (missing.status !== 2 || !missing.stderr.includes('dev, qa'))
				throw new Error(
					`an environment that is not there: ${missing.status} ${missing.stderr}`,
				);

			return { asked, said: missing.stderr.trim().slice(0, 120) };
		},
	);

	await check(
		'a request written in the app is sent by the broker, and saved as a file',
		async () => {
			const file = join(configDir, 'draft-check.http');

			rmSync(file, { force: true });
			seen.length = 0;
			await page.keyboard.press('Control+Shift+P');
			await page
				.getByRole('combobox', { name: 'Search' })
				.fill('new http');
			await page
				.getByRole('option', { name: 'New HTTP request' })
				.click();
			await seeText();
			await page.keyboard.press('Control+A');
			await page.keyboard.type(`### Loose\nGET ${origin}/draft`);

			await seeForm();
			await page.getByRole('button', { name: 'Send Loose' }).click();
			await page
				.getByRole('region', { name: 'Answer of Loose' })
				.getByText('200', { exact: true })
				.waitFor();

			if (seen[0]?.url !== '/draft')
				throw new Error(`the server was asked ${seen[0]?.url}`);

			await page
				.getByRole('button', { exact: true, name: 'Save' })
				.click();

			const where = page.getByRole('dialog', { name: 'Save as a file' });

			await where.getByLabel('Path of the file').fill(file);
			await where.getByRole('button', { name: 'Save' }).click();
			await where.waitFor({ state: 'hidden' });
			await page
				.getByText('Draft', { exact: true })
				.waitFor({ state: 'detached' });

			const written = readFileSync(file, 'utf8');

			if (!written.includes(`GET ${origin}/draft`))
				throw new Error(`the file holds ${written}`);

			rmSync(file, { force: true });
			// its tab is closed: the terminal is on show again for what follows
			await page.keyboard.press('Control+Shift+W');
			await page.locator('[data-pane]').first().waitFor();

			return { file };
		},
	);

	await check(
		'a request logs in first, keeps the token out of sight, and runs its scripts, in the app and from the console',
		async () => {
			const chain = join(configDir, 'chain-check.http');
			const text = [
				// the first one is the one that is open once it is pasted
				'### Mine',
				'# @depends login',
				`GET ${origin}/me?page={{page}}`,
				'Authorization: Bearer {{secret:CHECK_TOKEN}}',
				'',
				'< {%',
				"pm.variables.set('page', String(6 * 7));",
				'%}',
				'> {%',
				"pm.test('it is mine', () => {",
				"	pm.expect(pm.response.json().url).to.equal('/me?page=42');",
				'});',
				"console.log('seen', pm.response.json().headers.authorization);",
				'%}',
				'',
				'### Log in',
				'# @name login',
				'# @save CHECK_TOKEN = $.access_token secret 127.0.0.1',
				`POST ${origin}/token`,
			].join('\n');
			const asked = () => seen.map(({ url }) => url).join(' ');
			const proves = (told) => {
				if (seen.at(-1)?.headers.authorization !== `Bearer ${TOKEN}`)
					throw new Error('the server did not get the token');
				if (told.includes(TOKEN))
					throw new Error('the token is in what is shown');
			};

			seen.length = 0;
			writeFileSync(chain, text);

			const started = performance.now();
			const done = await vektora(configDir, [
				'http',
				'run',
				chain,
				'Mine',
			]);
			const cliMs = Math.round(performance.now() - started);
			const out = `${done.stdout}${done.stderr}`;

			if (done.status !== 0)
				throw new Error(`it ended with ${done.status}: ${out}`);
			if (asked() !== '/token /me?page=42')
				throw new Error(`the server was asked ${asked()}`);
			if (!out.includes('it is mine'))
				throw new Error(`its test is not told: ${out}`);

			proves(out);
			// a test that fails is told by the code it ends with
			writeFileSync(chain, text.replace('page=42', 'page=43'));

			const failed = await vektora(configDir, [
				'http',
				'run',
				chain,
				'Mine',
			]);

			rmSync(chain, { force: true });

			if (failed.status !== 1)
				throw new Error(`a failed test ends with ${failed.status}`);

			seen.length = 0;
			await page.keyboard.press('Control+Shift+P');
			await page
				.getByRole('combobox', { name: 'Search' })
				.fill('new http');
			await page
				.getByRole('option', { name: 'New HTTP request' })
				.click();
			await seeText();
			await page.keyboard.press('Control+A');
			await page.evaluate((pasted) => {
				const data = new DataTransfer();

				data.setData('text/plain', pasted);
				document.activeElement.dispatchEvent(
					new ClipboardEvent('paste', {
						bubbles: true,
						cancelable: true,
						clipboardData: data,
					}),
				);
			}, text);
			await seeForm();
			await page.getByRole('button', { name: 'Send Mine' }).click();
			await page.getByRole('button', { name: 'Trust and send' }).click();

			const answer = page.getByRole('region', { name: 'Answer of Mine' });

			await answer.getByText('200', { exact: true }).first().waitFor();
			await answer.getByRole('tab', { name: /^Tests/u }).click();
			await answer.getByText('it is mine').first().waitFor();
			await shot('secret-05-chain');
			proves(await page.content());

			// the token is good for an hour: it is not asked for again
			await page.getByRole('button', { name: 'Send Mine' }).click();
			await page.waitForTimeout(800);

			if (asked() !== '/token /me?page=42 /me?page=42')
				throw new Error(`the server was asked ${asked()}`);

			await page.keyboard.press('Control+Shift+W');
			await page
				.getByRole('alertdialog')
				.getByRole('button')
				.last()
				.click();
			await page.locator('[data-pane]').first().waitFor();

			return { asked: asked(), cliMs };
		},
	);

	await check(
		'a command is run with a secret in its environment, and only when asked',
		async () => {
			// a secret is not given to a command until the person says it may be
			const refused = await vektora(configDir, [
				'run',
				'--secret',
				NAME,
				'--',
				process.execPath,
				'-e',
				'console.log("ran")',
			]);

			if (
				refused.status !== 2 ||
				refused.stdout.includes('ran') ||
				!refused.stderr.includes('not given to commands')
			)
				throw new Error(
					`before it was allowed: ${refused.stdout}${refused.stderr}`,
				);

			const dialog = await openSecrets();

			await dialog.getByRole('button', { name: `Edit ${NAME}` }).click();

			const form = page.getByRole('dialog', { name: `Edit ${NAME}` });

			await form
				.getByRole('switch', { name: 'May be given to a command' })
				.click();
			await form.getByRole('button', { name: 'Save' }).click();
			await form.waitFor({ state: 'hidden' });
			await dialog.getByText('For commands').first().waitFor();
			await closeSettings(dialog);

			// the command says whether the value is the right one, never the value
			const tells =
				'const v = process.env.CHECK_TOKEN ?? process.env.' +
				NAME +
				"; console.log(v === process.argv[1] ? 'same' : 'not', Object.keys(process.env).filter((k) => k.includes('CHECK')).join());";
			const renamed = await vektora(configDir, [
				'run',
				'--secret',
				`${NAME}=CHECK_TOKEN`,
				'--',
				process.execPath,
				'-e',
				tells,
				VALUE,
			]);
			const without = await vektora(configDir, [
				'run',
				'--',
				process.execPath,
				'-e',
				tells,
				VALUE,
			]);
			const code = await vektora(configDir, [
				'run',
				'--secret',
				NAME,
				'--',
				process.execPath,
				'-e',
				'process.exit(7)',
			]);
			const unknown = await vektora(configDir, [
				'run',
				'--secret',
				'VEKTORA_CHECK_NO_SUCH',
				'--',
				process.execPath,
				'-e',
				'console.log("ran")',
			]);

			if (renamed.stdout.trim() !== 'same CHECK_TOKEN')
				throw new Error(
					`with the secret: ${renamed.stdout}${renamed.stderr}`,
				);
			if (without.stdout.trim() !== 'not')
				throw new Error(`with nothing asked: ${without.stdout}`);
			if (code.status !== 7)
				throw new Error(`the code of the command was ${code.status}`);
			if (unknown.status !== 2 || unknown.stdout.includes('ran'))
				throw new Error(
					`a secret that is not there: ${unknown.stdout}`,
				);

			return { refused: unknown.stderr.trim() };
		},
	);

	await check(
		'a value of an environment marked as a secret is kept in the store, and used by name',
		async () => {
			const kept = `env_${Date.now()}_5e4d3c2b`;
			const dialog = await openSecrets();

			await goToSetting(dialog, 'variables/environments');
			await dialog
				.getByRole('button', { name: 'Add environment' })
				.click();

			const form = page.getByRole('dialog', { name: 'New environment' });

			await form.locator('input[name="name"]').fill('vektorachk');
			await form.getByLabel('Name of value 1').fill('host');
			await form
				.getByLabel('Value of host')
				.fill(`127.0.0.1:${server.address().port}`);
			await form.getByRole('button', { name: 'Add value' }).click();
			await form.getByLabel('Name of value 2').fill('token');
			await form
				.getByRole('switch', { name: 'Keep token as a secret' })
				.click();
			await form.getByLabel('Value of token').fill(kept);
			await form.getByLabel('Allowed hosts of token').fill('127.0.0.1');
			await form
				.getByRole('switch', { name: 'Give token to commands' })
				.click();
			await form.getByRole('button', { name: 'Save' }).click();
			await form.waitFor({ state: 'hidden' });
			await dialog
				.getByRole('button', { name: 'Edit vektorachk' })
				.waitFor();

			try {
				const config = readFileSync(
					join(configDir, 'config.json'),
					'utf8',
				);

				if (
					config.includes(kept) ||
					(await page.content()).includes(kept)
				)
					throw new Error(
						'the value is in the settings or in the page',
					);
				if (!config.includes('{{secret:VEKTORACHK_TOKEN}}'))
					throw new Error('the environment does not name its secret');

				seen.length = 0;

				const asked = await cli(
					'GET',
					'http://{{host}}/env',
					'-H',
					'X-Key: {{token}}',
					'--env',
					'vektorachk',
				);
				const out = `${asked.stdout}${asked.stderr}`;

				if (seen[0]?.headers['x-key'] !== kept)
					throw new Error(
						`the server did not get it: ${out.slice(0, 200)}`,
					);
				if (out.includes(kept))
					throw new Error('the value is in what was printed');

				const ran = await vektora(configDir, [
					'run',
					'--env',
					'vektorachk',
					'--',
					process.execPath,
					'-e',
					"console.log(process.env.token === process.argv[1] ? 'same' : 'not', process.env.host)",
					kept,
				]);

				if (!ran.stdout.startsWith('same 127.0.0.1'))
					throw new Error(`a command got ${ran.stdout}${ran.stderr}`);
			} finally {
				// the environment goes, and its secret with it
				await dialog
					.getByRole('button', { name: 'Delete vektorachk' })
					.click();
				await page
					.getByRole('alertdialog')
					.getByRole('button', { name: 'Delete' })
					.click();
				await dialog
					.getByRole('button', { name: 'Edit vektorachk' })
					.waitFor({ state: 'detached' });
			}

			// it goes once the settings are written, a moment after its row
			const isLeft = () =>
				readFileSync(join(configDir, 'secrets.json'), 'utf8').includes(
					'VEKTORACHK_TOKEN',
				);

			for (let tries = 0; isLeft() && tries < 20; tries++)
				await page.waitForTimeout(100);

			if (isLeft())
				throw new Error(
					'the secret of an environment that is gone stays',
				);

			await closeSettings(dialog);
		},
	);

	await check('a secret is not sent where it is not allowed', async () => {
		seen.length = 0;

		const elsewhere = await cli(
			'GET',
			`http://localhost:${server.address().port}/x`,
			'-H',
			`X-Key: {{secret:${NAME}}}`,
		);
		const plain = await cli(
			'GET',
			'http://example.invalid/x',
			'-H',
			`X-Key: {{secret:${NAME}}}`,
		);

		for (const done of [elsewhere, plain]) {
			if (done.status !== 2)
				throw new Error(`it ended with ${done.status}: ${done.stderr}`);
			if (`${done.stdout}${done.stderr}`.includes(VALUE))
				throw new Error('the value is in the refusal');
		}

		if (seen.length > 0) throw new Error('a request was made');

		return { said: elsewhere.stderr.trim().slice(0, 120) };
	});

	await check(
		'an agent reaches the broker from a terminal of the app',
		async () => {
			seen.length = 0;
			await page.locator('[data-pane]').first().click();
			await page.waitForFunction(
				() =>
					Object.values(globalThis.__vektoraTerminals?.() ?? {}).some(
						Boolean,
					),
				null,
				{ timeout: 30_000 },
			);
			// the default shell of this machine is PowerShell
			await page.keyboard.type(
				`& $env:VEKTORA_CLI http GET "${origin}/from-terminal" -H "X-Key: {{secret:${NAME}}}"`,
			);
			await page.keyboard.press('Enter');
			await page.waitForFunction(
				(name) =>
					Object.values(globalThis.__vektoraTerminals?.() ?? {})
						.join('\n')
						.includes(`[secret:${name}]`),
				NAME,
				{ timeout: 30_000 },
			);
			await shot('secret-02-terminal');

			const screen = await page.evaluate(() =>
				Object.values(globalThis.__vektoraTerminals?.() ?? {}).join(
					'\n',
				),
			);

			if (seen[0]?.headers['x-key'] !== VALUE)
				throw new Error('the server did not get the secret');
			if (screen.includes(VALUE))
				throw new Error('the value is on the screen of the terminal');
		},
	);

	await check(
		'a secret that is deleted is forgotten by the system',
		async () => {
			await page
				.getByRole('button', { exact: true, name: 'Settings' })
				.click();

			const dialog = page.getByRole('dialog', { name: 'Settings' });

			await goToSetting(dialog, 'variables/secrets');
			await dialog
				.getByRole('button', { name: `Delete ${NAME}` })
				.click();
			await page
				.getByRole('alertdialog')
				.getByRole('button', { name: 'Delete' })
				.click();
			await dialog
				.getByText(NAME, { exact: true })
				.waitFor({ state: 'detached' });
			// the app is left as it was found: the settings closed
			await closeSettings(dialog);

			if (execFileSync('cmdkey', ['/list']).toString().includes(NAME))
				throw new Error('the system still has it');

			const gone = await cli(
				'GET',
				`${origin}/x`,
				'-H',
				`X-Key: {{secret:${NAME}}}`,
			);

			if (gone.status !== 2) throw new Error('a request still named it');
		},
	);
} finally {
	await browser.close();
	server.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
