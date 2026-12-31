import { describe, expect, test } from 'vitest';
import { type LiveEvent, type LiveMessage } from '../../../ipc/ipc.model.ts';
import {
	addEvents,
	EMPTY_LOG,
	exportMessages,
	findMessages,
	lineOf,
	MOST_BYTES,
	MOST_MESSAGES,
	readSaved,
} from './live.model.ts';

const said = (
	number: number,
	more: Partial<LiveMessage> = {},
): LiveEvent & LiveMessage => ({
	at: 0,
	details: [],
	isCut: false,
	kind: 'text',
	label: '',
	number,
	redacted: 0,
	size: 2,
	text: `m${number}`,
	type: 'message',
	way: 'in',
	...more,
});

describe('what a connection says', () => {
	test('it opens, speaks and closes', () => {
		const log = addEvents(
			EMPTY_LOG,
			[
				{ details: [['a', 'b']], type: 'open', url: 'wss://a.dev' },
				said(1),
				said(2, { way: 'out' }),
				said(3, { kind: 'control' }),
				{
					by: 'server',
					code: '1000',
					details: [],
					text: 'bye',
					type: 'closed',
				},
			],
			9,
		);

		expect(log).toMatchObject({
			end: { by: 'server', code: '1000' },
			openedAt: 9,
			received: 1,
			sent: 1,
			url: 'wss://a.dev',
		});
		expect(log.end).not.toHaveProperty('type');
		expect(log.messages).toHaveLength(3);
	});

	test('the oldest give way, and are counted', () => {
		const many = Array.from({ length: MOST_MESSAGES + 10 }, (_, at) =>
			said(at + 1),
		);
		const log = addEvents(
			addEvents(EMPTY_LOG, many, 0),
			[{ bytes: 5, messages: 7, type: 'dropped' }],
			0,
		);

		expect(log.messages).toHaveLength(MOST_MESSAGES);
		expect(log.messages[0]?.number).toBe(11);
		expect(log.dropped).toBe(17);
		expect(log.received).toBe(MOST_MESSAGES + 10);
		expect(log.bytes).toBe(
			log.messages.reduce((sum, { text }) => sum + text.length, 0),
		);
	});

	test('what is too heavy goes too, but for the last one', () => {
		const heavy = 'x'.repeat(MOST_BYTES / 2 + 1);
		const log = addEvents(
			EMPTY_LOG,
			[said(1, { text: heavy }), said(2, { text: heavy })],
			0,
		);

		expect(log.messages.map(({ number }) => number)).toStrictEqual([2]);
		expect(log.dropped).toBe(1);
	});

	test('messages are found, and written one to a line', () => {
		const messages = [
			said(1, { label: 'sensors/kitchen', text: '{"t":\n 21}' }),
			said(2, { way: 'out' }),
		];

		expect(findMessages(messages, 'KITCHEN')).toHaveLength(1);
		expect(findMessages(messages, '', 'out')).toHaveLength(1);
		expect(lineOf(messages[0])).toBe('{"t": 21}');
		expect(
			exportMessages(messages)
				.trim()
				.split('\n')
				.map((line) => (JSON.parse(line) as LiveMessage).way),
		).toStrictEqual(['in', 'out']);
	});
});

describe('a message kept in a file, for the form', () => {
	test('one of MQTT says its topic, and how it goes, on its first line', () => {
		expect(
			readSaved('topic', 'a/b c qos=1 retain\n{"x":1}\nmore'),
		).toStrictEqual({
			isRetained: true,
			name: 'a/b c',
			qos: 1,
			text: '{"x":1}\nmore',
			wantsAck: false,
		});
		expect(readSaved('topic', 'retain')).toMatchObject({
			isRetained: false,
			name: 'retain',
			text: '',
		});
	});

	test('one of Socket.IO is its event and its arguments, as they were written', () => {
		expect(
			readSaved(
				'event',
				'ack ["chat \\"x\\"", {"id": 12345678901234567890}, [1]]',
			),
		).toMatchObject({
			name: 'chat "x"',
			text: '[{"id": 12345678901234567890}, [1]]',
			wantsAck: true,
		});
		expect(readSaved('event', '["ping"]')).toMatchObject({
			name: 'ping',
			text: '',
			wantsAck: false,
		});
		// not an event as it is written: left for the person to see
		expect(readSaved('event', 'hello')).toMatchObject({
			name: '',
			text: 'hello',
		});
	});

	test('any other is its text', () => {
		expect(readSaved('message', 'a qos=1\nb').text).toBe('a qos=1\nb');
	});
});
