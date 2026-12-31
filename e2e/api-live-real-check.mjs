// @ts-check
/**
 * Checks, in the built app, the connections that stay open against servers of this
 * machine that this check starts: WebSocket, events, Socket.IO, gRPC (from a `.proto`
 * file) and MQTT. Each is opened, spoken over and closed; what fails says why; and
 * closing a tab ends what it had open.
 *
 * The app is started by this script, with settings and folders of its own. Nothing
 * leaves this machine, no secret is used and nothing spends tokens.
 *
 *   VEKTORA_EXE=<vektora.exe> PLAYWRIGHT_CORE=<path to playwright-core> \
 *     node e2e/api-live-real-check.mjs [--shots <dir>]
 */
import { execFileSync, spawn } from 'node:child_process';
import {
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PROTO, startGrpc, startMqtt, startWeb } from './live-servers.lib.mjs';
import { startTerminal } from './start.lib.mjs';

const corePath = process.env.PLAYWRIGHT_CORE;
const { chromium } = await import(
	corePath
		? pathToFileURL(join(corePath, 'index.mjs')).href
		: 'playwright-core'
);

const exe = process.env.VEKTORA_EXE;
const port = Number(process.env.VEKTORA_CDP_PORT ?? 9351);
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

// the whole path: a short one (`SOMEON~1`) is not what a shell says it is in
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'vektora-live-')));
const configDir = join(root, 'config');
const project = join(root, 'project');
const [web, grpc, mqtt] = await Promise.all([
	startWeb(),
	startGrpc(),
	startMqtt(),
]);

mkdirSync(configDir);
mkdirSync(project);
writeFileSync(join(project, 'greeter.proto'), PROTO);
writeFileSync(
	join(project, 'live.http'),
	`### Socket
WEBSOCKET ws://127.0.0.1:${web.port}/ws
X-Check: vektora

{"first":true}

### Events
GET http://127.0.0.1:${web.port}/events

### Room
SOCKETIO http://127.0.0.1:${web.port}/

ack ["join", {"room": 1}]

### Sensors
MQTT mqtt://127.0.0.1:${mqtt.port}
Version: 3.1.1
Subscribe: sensors/#

### Refused
WEBSOCKET ws://127.0.0.1:1/ws

### Greet
# @proto greeter.proto
GRPC http://127.0.0.1:${grpc.port}/e2e.v1.Greeter/Hello
X-Check: vektora

{"name": "Ana"}

### Count
# @proto greeter.proto
GRPC http://127.0.0.1:${grpc.port}/e2e.v1.Greeter/Count

{"name": "Ana"}

### Fail
# @proto greeter.proto
GRPC http://127.0.0.1:${grpc.port}/e2e.v1.Greeter/Fail

{"name": "Ana"}
`,
);
writeFileSync(
	join(configDir, 'config.json'),
	JSON.stringify({ window: { railOffered: true } }),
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
			browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
		} catch (error) {
			if (tries > 40) throw error;

			await sleep(500);
		}

	const page = browser
		.contexts()
		.flatMap((context) => context.pages())
		.find((candidate) => !candidate.url().startsWith('devtools://'));
	const shot = async (name) => {
		if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
	};
	const client = page.locator('[data-api-client]').last();
	const live = client.locator('[data-live]');
	const said = live.getByRole('list', { exact: true, name: 'Messages' });
	const composer = live.getByRole('group', { name: 'Write a message' });
	const button = (name) =>
		client.getByRole('button', { exact: true, name }).first();
	const open = async (name) => {
		await page
			.locator('aside[data-side="left"]')
			.getByRole('treeitem', { name: new RegExp(`${name}$`, 'u') })
			.dblclick();
		await client
			.getByRole('tab', { name: new RegExp(name, 'u'), selected: true })
			.waitFor();
	};
	/** Trusts the file when it is asked for: it reads a `.proto`. */
	const connect = async () => {
		const trust = page.getByRole('button', { name: 'Trust and send' });

		await button('Connect').click();
		await trust.or(live).first().waitFor();
		await sleep(300);
		if (await trust.isVisible()) await trust.click();
	};
	const write = async (text) => {
		await composer.getByRole('textbox', { name: 'Message' }).click();
		await page.keyboard.press('Control+A');
		await page.keyboard.insertText(text);
	};
	/** Waits for something this script can tell; the app has a moment for it. */
	const until = async (is, message) => {
		for (let tries = 0; tries < 40; tries += 1) {
			if (is()) return;

			await sleep(100);
		}

		throw new Error(message);
	};

	page.setDefaultTimeout(10_000);
	await startTerminal(page);
	await sleep(2500);
	await page.keyboard.type(`cd '${project}'`);
	await page.keyboard.press('Enter');
	await sleep(1500);
	await page.keyboard.press('Control+Shift+H');

	await check('WebSocket', async () => {
		await open('Socket');
		await connect();
		await said.getByText('"first":true').nth(1).waitFor();
		await write('{"second":"ñandú"}');
		await page.keyboard.press('Control+Enter');
		await said.getByText('ñandú').nth(1).waitFor();
		expect(
			web.seen.at(-1)?.['x-check'] === 'vektora',
			'its header did not go',
		);
		await shot('1-websocket');
		await button('Disconnect').click();
		await live.getByText('You closed it').waitFor();
		await until(() => web.open() === 0, 'the server still has it');
	});

	await check('an answer with events is followed', async () => {
		await open('Events');
		await client.getByRole('button', { name: /^Send Events/u }).click();
		await said.getByText('"turn":3').waitFor();
		await live.getByRole('button', { name: 'Disconnect' }).click();
		await until(() => web.open() === 0, 'the server still sends');
	});

	await check('Socket.IO, with what it confirms', async () => {
		await open('Room');
		await connect();
		await said.getByText('["taken"]').waitFor();
		await composer
			.getByRole('textbox', { name: 'Name of the event' })
			.fill('move');
		await write('[7]');
		await composer
			.getByRole('button', { exact: true, name: 'Send' })
			.click();
		await said.getByText('[7]').nth(1).waitFor();
		await shot('2-socketio');
		await button('Disconnect').click();
		await until(() => web.open() === 0, 'the server still has it');
	});

	await check('MQTT', async () => {
		await open('Sensors');
		await connect();
		await said.getByText('Subscribed').waitFor();
		await composer
			.getByRole('textbox', { name: 'Topic' })
			.fill('sensors/door');
		await composer
			.getByRole('combobox', { name: /^How sure/u })
			.selectOption('1');
		await write('{"on":true}');
		await composer.getByRole('button', { name: 'Publish' }).click();
		await said.getByText('Delivered').waitFor();
		await said.getByText('"on":true').nth(1).waitFor();
		await shot('3-mqtt');
	});

	await check('a tab that is closed ends its connection', async () => {
		expect(mqtt.open() === 1, `${mqtt.open()} connections before`);
		await client
			.getByRole('tab', { name: /Sensors/u })
			.click({ button: 'middle' });
		await until(() => mqtt.open() === 0, 'the server still has it');
	});

	await check('gRPC, from its .proto file', async () => {
		await open('Greet');
		await connect();
		await said.getByText('hello Ana 0').waitFor();
		await live.getByText('The server closed it: OK').waitFor();
		expect(
			grpc.seen.at(-1)?.['x-check'] === 'vektora',
			'its metadata did not go',
		);
		await open('Count');
		await connect();
		await said.getByText('hello Ana 2').waitFor();
		await client.getByRole('tab', { name: /^Service/u }).click();
		await button('Read the files').click();
		await client
			.getByRole('region', { name: 'e2e.v1.Greeter' })
			.getByRole('button', { name: /^Fail/u })
			.waitFor();
		await shot('4-grpc');
		await open('Fail');
		await connect();
		await live.getByText(/NOT_FOUND.*nobody here/u).waitFor();
	});

	await check('one that is refused says why', async () => {
		await open('Refused');
		await connect();
		await live.getByRole('alert').waitFor();
		await shot('5-refused');

		return { said: await live.getByRole('alert').innerText() };
	});
} catch (error) {
	results.push({ error: String(error), name: 'the app', ok: false });
} finally {
	await browser?.close().catch(() => undefined);

	// only the app this check started is ended, with what it started
	try {
		execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], {
			stdio: 'ignore',
		});
	} catch {
		// it had ended already
	}
	for (const server of [web, grpc, mqtt]) server.close();
	await sleep(1500);
	// the web view lets go of its files a moment after it ends
	rmSync(root, {
		force: true,
		maxRetries: 10,
		recursive: true,
		retryDelay: 400,
	});
}

console.log(JSON.stringify({ results }, null, 2));
if (results.some(({ ok }) => !ok)) process.exit(1);
