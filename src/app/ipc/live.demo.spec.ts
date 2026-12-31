import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type HttpRun, type LiveEvent, type LiveMessage } from './ipc.model.ts';
import { createDemoSecrets } from './secrets.demo.ts';

const runOf = (text: string, id = 'a'): HttpRun => ({
	id,
	fresh: false,
	index: 0,
	pane: 'pane',
	path: 'x.http',
	text,
	trusted: true,
});

describe('the connections of the preview', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	const setUp = async (text: string) => {
		const { http, live } = createDemoSecrets(() => ({
			activeEnvironment: 'dev',
			environments: [],
			variables: { host: 'api.example.com' },
		}));
		const events: LiveEvent[] = [];
		const opening = live.open(runOf(text), (given) => {
			events.push(...given);
		});

		await vi.advanceTimersByTimeAsync(200);

		const opened = await opening;
		const said = (way: 'in' | 'out') =>
			events
				.filter(
					(event): event is LiveMessage & { type: 'message' } =>
						event.type === 'message' && event.way === way,
				)
				.map(({ label, text: one }) =>
					label ? `${label} ${one}` : one,
				);

		return { said, events, http, live, opened };
	};

	test('each protocol has someone on the other side', async () => {
		const socket = await setUp(
			'WEBSOCKET wss://{{host}}/ws\nX: {{secret:API_TOKEN}}\n\nhi {{host}}',
		);

		await vi.advanceTimersByTimeAsync(300);
		expect(socket.opened.isOpen).toBe(true);
		expect(socket.opened.steps[0]?.sent).toMatchObject({
			headers: [['X', '[secret:API_TOKEN]']],
			url: 'wss://api.example.com/ws',
		});
		expect(socket.events[0]?.type).toBe('open');
		expect(socket.said('out')).toEqual(['hi api.example.com']);
		expect(socket.said('in')).toContain('hi api.example.com');
		await socket.live.close('a');
		expect(socket.events.at(-1)).toMatchObject({
			by: 'you',
			type: 'closed',
		});
		await expect(socket.live.send('a', { text: 'x' })).rejects.toThrow(
			'closed',
		);

		const greeter = await setUp(
			'GRPC localhost:50051/greet.v1.Greeter/Gather\n\n{"person":{"name":"Ana"}}\n===\n{"person":{"name":"Luis"}}\n=== end',
		);

		await vi.advanceTimersByTimeAsync(300);
		expect(greeter.said('in').at(-1)).toBe(
			'{"text":"hello Ana, Luis","number":"2"}',
		);
		expect(greeter.events.at(-1)).toMatchObject({
			by: 'server',
			code: 'OK',
		});

		const room = await setUp(
			'SOCKETIO https://{{host}}\n\nack ["join", 1]',
		);

		await vi.advanceTimersByTimeAsync(300);
		expect(room.said('in')).toEqual(
			expect.arrayContaining(['join ["ok"]', 'join [1]']),
		);

		const sensors = await setUp(
			'MQTT mqtts://{{host}}\nSubscribe: a/+\n\na/b qos=1 retain\n21',
		);

		await vi.advanceTimersByTimeAsync(300);
		expect(sensors.said('out')).toEqual(['a/b 21']);
		expect(sensors.said('in')).toEqual(
			expect.arrayContaining(['subscribed ', 'delivered ', 'a/b 21']),
		);
		await expect(sensors.live.send('a', { topic: 'a/#' })).rejects.toThrow(
			'topic',
		);
	});

	test('one that does not open says why, and one that is slow may be given up on', async () => {
		const missing = await setUp('WEBSOCKET wss://{{host}}/missing');

		expect(missing.opened).toMatchObject({
			isOpen: false,
			steps: [
				{
					error: 'could not connect to api.example.com: it was refused',
				},
			],
		});
		expect(missing.events).toEqual([]);

		const waiting = missing.live.open(
			runOf('SSE https://{{host}}/slow'),
			vi.fn(),
		);

		await missing.live.close('a');
		await expect(waiting).resolves.toMatchObject({
			isOpen: false,
			steps: [{ error: 'it was cancelled' }],
		});
	});

	test('an ordinary request whose answer is a stream is followed', async () => {
		const { http, live } = await setUp('SSE https://{{host}}');
		const events: LiveEvent[] = [];
		const text = 'GET https://{{host}}/events';
		const [step] = await http.run(runOf(text, 'b'), (given) => {
			events.push(...given);
		});

		expect(step?.response?.isStream).toBe(true);
		await vi.advanceTimersByTimeAsync(1500);
		expect(events.filter(({ type }) => type === 'message')).toHaveLength(2);
		await live.close('b');
		expect(events.at(-1)?.type).toBe('closed');

		// who does not follow it has it as any other
		const [plain] = await http.run(runOf(text, 'c'));

		expect(plain?.response?.isStream).toBeUndefined();
	});

	test('what is lost of a flood is said', async () => {
		const { events } = await setUp('WEBSOCKET wss://{{host}}/flood');

		await vi.advanceTimersByTimeAsync(300);
		expect(events).toContainEqual({
			bytes: 9000,
			messages: 750,
			type: 'dropped',
		});
	});
});
