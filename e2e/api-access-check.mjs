#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), who a request says it
 * is and how it leaves the computer: a token of OAuth 2 that is made, logged in and used,
 * a signature that is only written once it is whole, what the requests of a file share and
 * one leaves out, the cookies, and the proxy and the certificates of the settings. The core
 * is imitated (src/app/ipc/access.demo.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/api-access-check.mjs [--shots <dir>]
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

const url = process.env.VEKTORA_URL ?? 'http://localhost:1420';
const shotsFlag = process.argv.indexOf('--shots');
const shots = shotsFlag === -1 ? null : process.argv[shotsFlag + 1];

if (shots) mkdirSync(shots, { recursive: true });

const results = [];
const problems = [];

let onFail = async () => undefined;

const check = async (name, run) => {
	try {
		await run();
		results.push({ name, ok: true });
	} catch (error) {
		await onFail(name);
		results.push({
			error: String(error).split('\n').slice(0, 6).join(' / '),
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
		viewport: { height: 820, width: 1480 },
	});
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	onFail = (name) => shot(`failed-${name.replaceAll(' ', '-')}`);

	const field = (name) => page.getByRole('textbox', { exact: true, name });
	const client = page.locator('[data-api-client]').last();
	const row = (name) => panel.getByRole('treeitem', { name });
	const menu = (name) => page.getByRole('menuitem', { exact: true, name });
	const dialog = (name) => page.getByRole('dialog', { name });
	const panel = page.locator('aside[data-side="left"]');

	page.setDefaultTimeout(5000);
	page.on('console', (entry) => {
		if (entry.type() === 'error') problems.push(`console: ${entry.text()}`);
	});
	page.on('pageerror', (error) => problems.push(`page: ${error.message}`));
	await page.goto(url, { timeout: 40_000, waitUntil: 'networkidle' });
	await page
		.getByRole('button', { name: /^New terminal/u })
		.first()
		.click();
	await page.keyboard.press('Control+Shift+H');
	await row(/List the users/u).waitFor();

	const request = client.getByRole('region', {
		exact: true,
		name: 'Request',
	});
	const answer = client.getByRole('region', { name: /^Answer/u });
	const part = (name) =>
		request.getByRole('tab', { name: new RegExp(`^${name}`, 'u') });
	const kind = request.getByRole('combobox', { exact: true, name: 'Kind' });
	/** The text of the file, as it would be saved. */
	const text = async () => {
		await client
			.getByRole('button', { name: 'More of this request' })
			.click();
		await menu('See the text of the file').click();

		const written = await page
			.getByRole('textbox', { name: /^Text of / })
			.last()
			.innerText();

		await page.keyboard.press('Control+Shift+H');
		await page.keyboard.press('Control+Shift+H');
		await row(/List the users/u).click();
		await request.waitFor();

		return written;
	};

	await row(/List the users/u).click();
	await request.waitFor();

	await check('a token of OAuth 2 is made where it is needed', async () => {
		await part('Auth').click();
		await kind.selectOption({ label: 'OAuth 2' });
		await request.getByText('There are no tokens yet.').waitFor();
		await request.getByRole('button', { name: 'New token' }).click();

		const form = dialog('New OAuth 2 token');

		await form.getByLabel('Name', { exact: false }).first().fill('people');
		await form
			.getByLabel('How it is got')
			.selectOption({ label: 'With a code, in another device' });
		await form
			.getByLabel('Device page')
			.fill('https://auth.example.com/device');
		await form
			.getByLabel('Token address')
			.fill('http://auth.example.com/token');
		await form.getByLabel('Client ID').fill('vektora');
		await form
			.getByLabel('Sites it may be sent to')
			.fill('api.example.com');
		await shot('1-token');
		await form.getByRole('button', { name: 'Save' }).click();
		await form.getByText('The token address needs https.').waitFor();
		await form
			.getByLabel('Token address')
			.fill('https://auth.example.com/token');
		await form.getByRole('button', { name: 'Save' }).click();
		await form.waitFor({ state: 'hidden' });
		await request.getByText('Not logged in').waitFor();
	});

	await check('sending asks to log in, and goes after it', async () => {
		await client
			.getByRole('button', { name: 'Send List the users' })
			.click();

		const trust = page.getByRole('alertdialog');

		if (await trust.isVisible().catch(() => false))
			await trust.getByRole('button').last().click();

		await answer.getByRole('button', { name: 'Log in to people' }).click();
		await request.getByText('WXYZ-1234').waitFor();
		await shot('2-device');
		await answer.getByText('200').first().waitFor();
		await request.getByText('Ready', { exact: true }).waitFor();
	});

	await check('the stages and the cookies that went are told', async () => {
		await answer.getByRole('button', { name: /42/u }).click();
		await page.getByText('Securing (TLS)').waitFor();
		await shot('3-stages');
		await page.keyboard.press('Escape');
		await answer.getByRole('tab', { name: /^Cookies/u }).click();
		await answer.getByText('Sent: session').waitFor();
	});

	await check('a login that is stopped is not a failure', async () => {
		await request.getByRole('button', { name: 'Log in again' }).click();
		await request.getByRole('button', { name: 'Stop waiting' }).click();
		await request.getByText('Ready', { exact: true }).waitFor();
		expect(
			(await page.getByText('it was cancelled').count()) === 0,
			'it says it failed',
		);
	});

	await check('a signature is written once it is whole', async () => {
		await kind.selectOption({ label: 'AWS signature' });
		await request.getByText('Something is missing').waitFor();
		await field('Access key').fill('AKID');
		await field('Secret key').fill('{{secret:API_TOKEN}}');
		await field('Region').fill('us-east-1');
		await request.getByText('Something is missing').waitFor();
		await field('Service').fill('s3');
		await request
			.getByText('Something is missing')
			.waitFor({ state: 'hidden' });
		await shot('4-aws');

		const written = await text();

		expect(
			/# @auth aws AKID .*region=us-east-1/u.test(written) &&
				!written.includes('oauth2'),
			`the file says: ${written}`,
		);
		expect(
			!/^Authorization/mu.test(written.split('### Add a user')[0]),
			'the header of before is still there',
		);
	});

	await check('what a file shares goes with its requests', async () => {
		await part('Auth').click();
		await kind.selectOption({ label: 'None' });
		await request
			.getByRole('button', { name: 'Set for the whole file' })
			.click();

		const form = dialog('What the requests of this file share');

		await form
			.getByRole('combobox', { name: 'Headers: name 1' })
			.or(form.getByRole('textbox', { name: 'Headers: name 1' }))
			.fill('X-Tenant');
		await form.getByLabel('Who asks').selectOption({ label: 'OAuth 2' });
		await form
			.getByRole('combobox', { name: 'Token' })
			.selectOption({ label: 'people' });
		await form
			.getByRole('textbox', { name: 'Headers: value 1' })
			.fill('north');
		await shot('5-common');
		await form.getByRole('button', { name: 'Save' }).click();
		await form.waitFor({ state: 'hidden' });
		await request.getByText('The file says: OAuth 2').waitFor();
		await part('Headers').click();
		await request
			.getByRole('checkbox', { name: 'Send X-Tenant, from the file' })
			.click();
		await shot('6-shared');

		const written = await text();

		expect(
			written.includes('# @common-header X-Tenant: north') &&
				written.includes('# @common-auth oauth2 people') &&
				written.includes('# @without X-Tenant'),
			`the file says: ${written}`,
		);
	});

	await check('the cookies are seen, changed and deleted', async () => {
		await client
			.getByRole('button', { exact: true, name: 'Cookies' })
			.click();

		const jar = dialog('Cookies');

		await jar.getByRole('button', { name: 'Edit session' }).waitFor();
		await jar.getByRole('button', { name: 'New cookie' }).click();

		const form = dialog('New cookie');

		await form.getByLabel('Name').fill('theme');
		await form.getByLabel('Site').first().fill('api.example.com');
		await form.getByLabel('Value').fill('a;b');
		await form.getByRole('button', { name: 'Save' }).click();
		await form.getByText('A value has no ; in it.').waitFor();
		await form.getByLabel('Value').fill('dark');
		await form.getByRole('button', { name: 'Save' }).click();
		await form.waitFor({ state: 'hidden' });
		await jar.getByRole('button', { name: 'Edit theme' }).waitFor();
		await shot('7-cookies');
		await jar.getByRole('button', { name: 'Delete session' }).click();
		await jar
			.getByRole('button', { name: 'Edit session' })
			.waitFor({ state: 'hidden' });
		await page.keyboard.press('Escape');
		await jar.waitFor({ state: 'hidden' });
	});

	await check(
		'the network is set, and an unchecked site is told',
		async () => {
			await page.keyboard.press('Control+,');

			const settings = page.getByRole('dialog', { name: 'Settings' });

			await goToSetting(settings, 'network');
			await settings.getByText('people', { exact: true }).waitFor();
			await shot('8-network');
			await goToSetting(settings, 'network/proxy');
			await settings
				.getByRole('combobox', { exact: true, name: 'Proxy' })
				.selectOption({ label: 'The one I write' });
			await settings.getByLabel('Address of the proxy').fill('ftp://x');
			await settings
				.getByText('This is not the address of a proxy.')
				.waitFor();
			await settings
				.getByLabel('Address of the proxy')
				.fill('http://proxy.example.com:8080');
			await settings
				.getByLabel('Password of the proxy')
				.fill('never-shown');
			await shot('9-proxy');
			await settings
				.getByRole('button', { exact: true, name: 'Save' })
				.click();
			await settings
				.getByRole('button', { exact: true, name: 'Forget' })
				.waitFor();

			await goToSetting(settings, 'network/certificates');
			await settings.getByRole('button', { name: 'Add a file' }).click();

			const file = dialog('Add a file');

			await file.getByLabel('File of the authority').fill('ca.pem');
			await file.getByRole('button', { name: 'Save' }).click();
			await file
				.getByText('Write the full path of the file.')
				.last()
				.waitFor();
			await file
				.getByLabel('File of the authority')
				.fill('C:/certs/ca.pem');
			await file.getByRole('button', { name: 'Save' }).click();
			await settings
				.getByRole('button', { exact: true, name: 'Trust' })
				.click();
			await settings.getByText('Trusted', { exact: true }).waitFor();
			await settings.getByLabel('Add a site').fill('api.example.com');
			await settings
				.getByRole('button', { exact: true, name: 'Add' })
				.click();
			await page
				.getByRole('alertdialog')
				.getByRole('button', { name: 'Do not check it' })
				.click();
			await settings
				.getByRole('button', { name: 'Remove api.example.com' })
				.waitFor();
			await settings
				.getByText('Sites that are not checked')
				.scrollIntoViewIfNeeded();
			await shot('10-certificates');
			// the question is still leaving: Escape would be its, not of the settings
			await page.getByRole('alertdialog').waitFor({ state: 'hidden' });
			await leaveSettings(page);
			await client
				.getByRole('button', { name: 'Send List the users' })
				.click();
			await answer.getByText('Certificate not checked').waitFor();
			await shot('11-insecure');
		},
	);
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
