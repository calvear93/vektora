#!/usr/bin/env node
/**
 * Checks, in a real browser against the dev server (`bun run dev`), the connections that
 * stay open: each protocol is chosen, opened, spoken over and closed; its messages are
 * looked through, paused and seen whole; what fails says why; and a connection goes with
 * its tab. The core is imitated (src/app/ipc/live.demo.ts).
 *
 *   VEKTORA_URL=http://localhost:1437 node e2e/api-live-check.mjs [--shots <dir>]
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

	const live = client.locator('[data-live]');
	const said = live.getByRole('list', { exact: true, name: 'Messages' });
	const state = (name) => live.getByText(name, { exact: true }).first();
	const composer = live.getByRole('group', { name: 'Write a message' });
	const button = (name) =>
		client.getByRole('button', { exact: true, name }).first();
	const section = (name) =>
		client
			.getByRole('tablist', { name: 'Parts of the request' })
			.getByRole('tab', { name });

	/** Adds a request that speaks something, to somewhere, and connects it. */
	const speak = async (method, address, connects = true) => {
		await row(/users\.http/u)
			.getByRole('button', { name: /^New request/u })
			.click();
		await client.getByRole('button', { name: /^Method: /u }).click();
		await page
			.getByRole('menuitemcheckbox', { exact: true, name: method })
			.click();

		const url = client.getByRole('textbox', {
			exact: true,
			name: 'Address',
		});

		await url.click();
		await page.keyboard.press('Control+A');
		await page.keyboard.type(address);
		if (connects) await button('Connect').click();
	};
	const write = async (text) => {
		await composer.getByRole('textbox', { name: 'Message' }).click();
		await page.keyboard.press('Control+A');
		await page.keyboard.insertText(text);
	};

	await check('a WebSocket is opened, spoken over and closed', async () => {
		await speak('WebSocket', 'wss://api.example.com/live');
		await state('Connected').waitFor();
		await said.getByText('"type":"welcome"').waitFor();
		await write('{"action":"join","room":"B-204"}');
		await page.keyboard.press('Control+Enter');
		await said.getByText('"room":"B-204"').nth(1).waitFor();
		expect(
			(await said.getByRole('button').count()) === 3,
			'not 3 messages',
		);
		await said.getByRole('button').last().click();
		await live
			.getByRole('region', { exact: true, name: 'Message' })
			.getByText('B-204')
			.waitFor();
		await shot('1-websocket');
		await write('bye');
		await composer
			.getByRole('button', { exact: true, name: 'Send' })
			.click();
		await live.getByText('The server closed it: 1000: goodbye').waitFor();
		await button('Connect').waitFor();
	});

	await check('messages are looked through, and by their way', async () => {
		await live
			.getByRole('textbox', { name: 'Filter messages' })
			.fill('b-204');
		await page.waitForTimeout(100);
		expect(
			(await said.getByRole('button').count()) === 2,
			'not the 2 found',
		);
		await live.getByRole('radio', { name: 'Out' }).click({ force: true });
		await page.waitForTimeout(100);
		expect(
			(await said.getByRole('button').count()) === 1,
			'not the one sent',
		);
		await live
			.getByRole('textbox', { name: 'Filter messages' })
			.fill('zzz');
		await live.getByText('No message has that.').waitFor();
	});

	await check('gRPC offers what the server has, with a sample', async () => {
		await speak('gRPC', 'localhost:50051', false);
		await section(/^Service/u).click();
		await button('Ask the server').click();
		await client.getByRole('button', { name: /^Count/u }).click();
		await shot('2-services');
		await section(/^Messages/u).click();
		await client
			.getByRole('textbox', { name: 'Messages' })
			.getByText('person')
			.waitFor();
		await button('Connect').click();
		await live
			.getByText('The server closed it: OK')
			.waitFor({ timeout: 9000 });
		await said.getByText('Metadata').waitFor();
		await shot('3-grpc');
	});

	await check('Socket.IO sends an event, and it is confirmed', async () => {
		await speak('Socket.IO', 'https://api.example.com/rooms');
		await state('Connected').waitFor();
		await composer
			.getByRole('textbox', { name: 'Name of the event' })
			.fill('join');
		await write('[{"room":1}]');
		await composer
			.getByRole('checkbox', { name: 'Ask to confirm it' })
			.check({ force: true });
		await composer
			.getByRole('button', { exact: true, name: 'Send' })
			.click();
		await said.getByText('["ok"]').waitFor();
		await shot('4-socketio');
		await button('Disconnect').click();
		await live.getByText('You closed it').waitFor();
	});

	await check(
		'MQTT subscribes and publishes; a wrong topic is told',
		async () => {
			await speak('MQTT', 'mqtts://broker.example.com');
			await state('Connected').waitFor();

			const topic = composer.getByRole('textbox', { name: 'Topic' });
			const act = composer.getByRole('combobox', { name: 'What to do' });

			await act.selectOption('subscribe');
			await topic.fill('sensors/+');
			await composer.getByRole('button', { name: 'Subscribe' }).click();
			await said.getByText('Subscribed').waitFor();
			await said.getByText('sensors/kitchen').first().waitFor();
			await act.selectOption('send');
			await write('{"on":true}');
			await composer.getByRole('button', { name: 'Publish' }).click();
			await composer.getByRole('alert').waitFor();
			await topic.fill('sensors/door');
			await composer
				.getByRole('combobox', { name: /^How sure/u })
				.selectOption('1');
			await composer.getByRole('button', { name: 'Publish' }).click();
			await said.getByText('Delivered').waitFor();
			await shot('5-mqtt');
		},
	);

	await check('it is paused to be read, and goes on', async () => {
		await live.getByRole('button', { exact: true, name: 'Pause' }).click();

		const before = await said.getByRole('button').count();

		await live.getByText(/^Paused: \d+ more/u).waitFor();
		expect(
			(await said.getByRole('button').count()) === before,
			'it moved while it was paused',
		);
		await live.getByText(/^Paused: \d+ more/u).click();
		await page.waitForTimeout(150);
		expect(
			(await said.getByRole('button').count()) > before,
			'what was said meanwhile is not there',
		);
	});

	await check(
		'an answer that is a stream is followed, and stopped',
		async () => {
			await row(/users\.http/u)
				.getByRole('button', { name: /^New request/u })
				.click();
			await client
				.getByRole('textbox', { exact: true, name: 'Address' })
				.click();
			await page.keyboard.press('Control+A');
			await page.keyboard.type('https://api.example.com/events');
			await page.keyboard.press('Control+Enter');
			await said.getByText('"symbol":"DOWN"').first().waitFor();
			await live.getByRole('button', { name: 'Disconnect' }).click();
			await live.getByText('You closed it').waitFor();
			await shot('6-sse');
		},
	);

	await check('too many messages: what is not here is told', async () => {
		await speak('WebSocket', 'wss://api.example.com/flood');
		await live.getByText(/old ones are gone/u).waitFor();
		expect(
			(await said.getByRole('button').count()) < 80,
			'every message is drawn',
		);
	});

	await check('one that cannot be opened says why', async () => {
		await speak('WebSocket', 'wss://api.example.com/missing');
		await live.getByRole('alert').waitFor();
		await state('Not connected').waitFor();
		await shot('7-failed');
		await speak('WebSocket', 'wss://api.example.com/slow');
		await state('Connecting').waitFor();
		await button('Cancel').click();
		await button('Connect').waitFor();
	});

	await check('a connection fits 900 px and dark', async () => {
		await page.emulateMedia({ colorScheme: 'dark' });
		await page.setViewportSize({ height: 700, width: 900 });
		await page.waitForTimeout(300);
		await shot('8-narrow');

		const wide = await client.evaluate(
			(node) => node.scrollWidth - node.clientWidth,
		);

		expect(
			wide <= 1,
			`it is ${wide} px wider: ${await client.evaluate((node) =>
				[...node.querySelectorAll(':not([role="tablist"] *)')]
					.filter(
						(one) =>
							one.getBoundingClientRect().right >
							node.getBoundingClientRect().right + 1,
					)
					.map((one) => one.className)
					.slice(0, 6)
					.join(', '),
			)}`,
		);
	});
} finally {
	await browser.close();
}

const failed = results.filter(({ ok }) => !ok);

console.log(
	JSON.stringify({ failed: failed.length, problems, results }, null, 2),
);
process.exit(failed.length > 0 || problems.length > 0 ? 1 : 0);
