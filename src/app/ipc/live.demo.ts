import {
	type HttpEntry,
	type LiveMessageText,
	parseHttpFile,
} from '../features/viewers/http/http.model.ts';
import {
	type GrpcMethod,
	type GrpcService,
	type HttpConfig,
	type HttpRun,
	type HttpStep,
	type LiveBridge,
	type LiveEnd,
	type LiveEvent,
	type LiveMessage,
	type LiveOutgoing,
	type Secret,
} from './ipc.model.ts';

const SECRET = /\{\{\s*secret:\s*(?<name>[A-Z][0-9A-Z_]*)\s*\}\}/gu;
const NAMED = /\{\{\s*(?<name>[\w$\-.]+)\s*\}\}/gu;

/** How long the demo takes to open a connection. */
const OPENING = 120;
/** How often what speaks on its own says something. */
const EVERY = 700;
/** How many messages `/flood` says, and how many of them are lost. */
const FLOOD = { lost: 750, told: 250 };

const SERVICE = 'greet.v1.Greeter';
const REPLY = 'greet.v1.HelloReply';
const ASKED = 'greet.v1.HelloRequest';

const SAMPLE = `{
  "person": {
    "name": ""
  },
  "times": 0
}`;

const method = (
	name: string,
	isClientStreaming: boolean,
	isServerStreaming: boolean,
): GrpcMethod => ({
	input: ASKED,
	isClientStreaming,
	isServerStreaming,
	name,
	output: REPLY,
	path: `${SERVICE}/${name}`,
	sample: SAMPLE,
});

/** The services of the demo: a method of each kind. */
const SERVICES: GrpcService[] = [
	{
		name: SERVICE,
		methods: [
			method('SayHello', false, false),
			method('Count', false, true),
			method('Gather', true, false),
			method('Chat', true, true),
		],
	},
	{
		name: 'grpc.health.v1.Health',
		methods: [
			{
				input: 'grpc.health.v1.HealthCheckRequest',
				isClientStreaming: false,
				isServerStreaming: false,
				name: 'Check',
				output: 'grpc.health.v1.HealthCheckResponse',
				path: 'grpc.health.v1.Health/Check',
				sample: '{\n  "service": ""\n}',
			},
		],
	},
];

/** A connection of the demo. */
interface Held {
	pane: string;
	send: (message: LiveOutgoing) => void;
	/** Ends it, and says why. */
	stop: (end: LiveEnd) => void;
}

/** What each protocol of the demo is given to speak with. */
interface Line {
	entry: HttpEntry;
	url: string;
	/** Runs something again and again until it ends. */
	every: (work: (turn: number) => void) => void;
	later: (work: () => void, time?: number) => void;
	open: (details: Array<[name: string, value: string]>) => void;
	say: (message: Partial<LiveMessage>) => void;
	stop: (end: LiveEnd) => void;
}

type Speak = (line: Line) => (message: LiveOutgoing) => void;

export interface DemoLiveOptions {
	http: () => HttpConfig;
	secrets: () => ReadonlyMap<string, Secret>;
}

/** The connections of the demo, and how a stream of an ordinary request joins them. */
export interface DemoLive {
	live: LiveBridge;
	/** Follows the answer of an ordinary request, as a connection of its name. */
	follow: (run: HttpRun, url: string, onLive: Tell) => void;
}

type Tell = (events: LiveEvent[]) => void;

const byYou = (): LiveEnd => ({ by: 'you', code: '', details: [], text: '' });

const byServer = (code: string, text = ''): LiveEnd => ({
	by: 'server',
	code,
	details: [],
	text,
});

const nameIn = (text: string) => {
	const name = /"name"\s*:\s*"(?<name>[^"]*)"/u.exec(text)?.groups?.name;

	return name === undefined || name === '' ? 'world' : name;
};

const reply = (text: string, number = 0) =>
	`{"text":${JSON.stringify(text)},"number":"${number}"}`;

const speakGrpc: Speak = ({ entry, every, later, open, say, stop, url }) => {
	const path = url.split('/').slice(-2).join('/');
	const called = SERVICES.flatMap(({ methods }) => methods).find(
		(one) => one.path === path,
	);

	if (!called)
		throw new Error(
			`${path || url} is not a method of the server: it has ${SERVICES.flatMap(({ methods }) => methods.map((one) => one.path)).join(', ')}`,
		);

	const { isClientStreaming, isServerStreaming, name } = called;
	const names: string[] = [];
	const finish = () => {
		stop({ ...byServer('OK'), details: [['x-served-by', 'demo']] });
	};
	const kinds = {
		'false-false': 'unary',
		'false-true': 'serverStreaming',
		'true-false': 'clientStreaming',
		'true-true': 'bidirectional',
	} as const;

	open([
		['method', path],
		['kind', kinds[`${isClientStreaming}-${isServerStreaming}`]],
	]);
	later(() => {
		say({
			details: [['content-type', 'application/grpc']],
			kind: 'control',
			label: 'metadata',
		});
	}, 20);

	const send = (message: LiveOutgoing) => {
		const text = message.text ?? '';

		if (message.act === 'end') {
			if (name === 'Gather')
				say({ text: reply(`hello ${names.join(', ')}`, names.length) });
			finish();

			return;
		}

		JSON.parse(text === '' ? '{}' : text);
		say({ text, way: 'out' });
		names.push(nameIn(text));
		if (name === 'Chat')
			later(() => {
				say({ text: reply(`hello ${nameIn(text)}`, names.length) });
			});
		if (name === 'SayHello' || name === 'Check')
			later(() => {
				say({
					text:
						name === 'Check'
							? '{"status":"SERVING"}'
							: reply(`hello ${nameIn(text)}`),
				});
				finish();
			}, 80);
		if (name === 'Count')
			every((turn) => {
				say({ text: reply(`hello ${nameIn(text)}`, turn) });
				if (turn === 5) finish();
			});
	};

	// one that takes a message goes with an empty one when the file has none
	if (!isClientStreaming && entry.messages.length === 0)
		later(() => {
			send({ text: '{}' });
		}, 30);

	return send;
};

const speakWebSocket: Speak = ({ later, open, say, stop }) => {
	open([
		['status', '101'],
		['upgrade', 'websocket'],
	]);
	later(() => {
		say({ text: '{"type":"welcome","session":"d3m0"}' });
	}, 60);

	return ({ act, isBinary, text = '' }) => {
		if (act === 'end') {
			stop(byYou());

			return;
		}

		say({ kind: isBinary ? 'binary' : 'text', text, way: 'out' });
		later(() => {
			if (text === 'bye') stop(byServer('1000', 'goodbye'));
			else say({ kind: isBinary ? 'binary' : 'text', text });
		});
	};
};

const speakSse: Speak = ({ every, open, say }) => {
	open([
		['status', '200'],
		['content-type', 'text/event-stream'],
	]);
	every((turn) => {
		say({
			details: [['id', String(turn)]],
			label: turn % 4 === 0 ? 'heartbeat' : 'price',
			text:
				turn % 4 === 0
					? '{}'
					: JSON.stringify({
							price: (100 + Math.sin(turn) * 5).toFixed(2),
							symbol: 'DOWN',
						}),
		});
	});

	return () => {
		throw new Error('SSE only listens');
	};
};

/** The event and the arguments of what is sent over Socket.IO. */
const eventOf = ({ event = '', text = '' }: LiveOutgoing) => {
	if (event !== '') {
		if (text.trim() === '') return { args: [], name: event };

		try {
			const args: unknown = JSON.parse(text);

			return { args: Array.isArray(args) ? args : [args], name: event };
		} catch {
			return { args: [text], name: event };
		}
	}

	try {
		const [name, ...args] = JSON.parse(text) as unknown[];

		if (typeof name === 'string') return { args, name };
	} catch {
		// said below, as for any other that is not one
	}

	throw new Error('an event is written as ["name", argument, …]');
};

const speakSocketIo: Speak = ({ later, open, say, stop, url }) => {
	let number = 0;

	open([
		['namespace', new URL(url).pathname],
		['sid', 'd3m0-s1d'],
	]);
	later(() => {
		say({ label: 'welcome', text: '[{"room":"lobby"}]' });
	}, 60);

	return (message) => {
		if (message.act === 'end') {
			stop(byYou());

			return;
		}
		if (message.act === 'subscribe' || message.act === 'unsubscribe')
			throw new Error('Socket.IO has no subscriptions: send an event');
		if (message.replyTo !== undefined && message.replyTo !== null) {
			say({
				details: [['confirms', String(message.replyTo)]],
				text: message.text ?? '',
				way: 'out',
			});

			return;
		}

		const { args, name } = eventOf(message);
		const id = String(number);

		if (message.wantsAck) number += 1;
		say({
			details: message.wantsAck ? [['ack', id]] : [],
			label: name,
			text: JSON.stringify(args),
			way: 'out',
		});
		later(() => {
			if (message.wantsAck)
				say({
					details: [['confirms', id]],
					label: name,
					text: '["ok"]',
				});
			say({ label: name, text: JSON.stringify(args) });
		});
	};
};

/** Whether a topic is of a filter: `+` is any level, `#` any that follow. */
const isOf = (topic: string, filter: string) => {
	const names = topic.split('/');
	const levels = filter.split('/');

	return (
		levels.every(
			(level, index) =>
				level === '#' || level === '+' || level === names[index],
		) &&
		(levels.at(-1) === '#' || levels.length === names.length)
	);
};

const speakMqtt: Speak = ({ entry, every, later, open, say, stop }) => {
	const filters = new Map<string, number>();
	let id = 0;
	const subscribe = (topic: string, qos: number) => {
		filters.set(topic, qos);
		later(() => {
			say({
				kind: 'control',
				label: 'subscribed',
				details: [
					['topic', topic],
					['qos', String(qos)],
				],
			});
		}, 60);
	};

	open([['session-present', 'false']]);

	for (const header of entry.headers) {
		const [topic = '', ...rest] = header.value.trim().split(/\s+/u);

		if (!header.isOff && header.name.toLowerCase() === 'subscribe')
			subscribe(
				topic,
				Number(
					/qos=(?<qos>\d)/iu.exec(rest.join(' '))?.groups?.qos ?? 0,
				),
			);
	}

	every((turn) => {
		const filter = [...filters.keys()][turn % Math.max(filters.size, 1)];

		if (filter !== undefined)
			say({
				details: [['qos', String(filters.get(filter) ?? 0)]],
				label: filter.replaceAll('+', 'kitchen').replace('#', 'state'),
				text: JSON.stringify({ t: 20 + (turn % 5) }),
			});
	});

	return ({ act, qos = 0, retain, text = '', topic = '' }) => {
		if (act === 'end') {
			stop(byYou());

			return;
		}
		if (act === 'subscribe') {
			subscribe(topic, qos);

			return;
		}
		if (act === 'unsubscribe') {
			filters.delete(topic);
			later(() => {
				say({
					details: [['topic', topic]],
					kind: 'control',
					label: 'unsubscribed',
				});
			}, 60);

			return;
		}
		if (topic === '' || /[#+]/u.test(topic))
			throw new Error(
				`\`${topic}\` is not a topic to publish to: it has no + or #`,
			);

		id += 1;

		const number = String(id);
		const details: Array<[string, string]> = [['qos', String(qos)]];

		if (retain) details.push(['retain', 'true']);
		if (qos > 0) details.push(['id', number]);
		say({ details, label: topic, text, way: 'out' });
		later(() => {
			if (qos > 0)
				say({
					kind: 'control',
					label: 'delivered',
					details: [
						['topic', topic],
						['id', number],
					],
				});
			if ([...filters.keys()].some((filter) => isOf(topic, filter)))
				say({ details, label: topic, text });
		}, 60);
	};
};

const SPEAK: Partial<Record<string, Speak>> = {
	GRPC: speakGrpc,
	MQTT: speakMqtt,
	SOCKETIO: speakSocketIo,
	SSE: speakSse,
	WEBSOCKET: speakWebSocket,
};

/** A message of a file, as it would be sent by hand. */
const outgoingOf = (
	entry: HttpEntry,
	{ ends, text }: LiveMessageText,
): LiveOutgoing => {
	if (ends) return { act: 'end' };
	if (entry.method === 'SOCKETIO' && /^ack[\s[]/u.test(text))
		return { text: text.slice(3).trim(), wantsAck: true };
	if (entry.method === 'MQTT') {
		const [line = '', ...rest] = text.split('\n');

		return {
			qos: Number(/\sqos=(?<qos>\d)/iu.exec(line)?.groups?.qos ?? 0),
			retain: /\sretain\b/iu.test(line),
			text: rest.join('\n'),
			topic: line.trim().split(' ')[0] ?? '',
		};
	}

	return { text };
};

/** The address with a scheme, as the core writes it. */
const withScheme = (url: string, isPlain: boolean) =>
	/^\w+:\/\//u.test(url) ? url : `${isPlain ? 'http' : 'https'}://${url}`;

/**
 * The connections of the browser preview. Each protocol has someone on the other side:
 * a greeter over gRPC, an echo over WebSocket and Socket.IO, prices over SSE and sensors
 * over MQTT. An address with `/missing` does not open, one with `/slow` never does, and
 * one with `/flood` says more than what can be told.
 *
 * @param options - the settings and the secrets of the preview
 *
 * @returns the bridge, and how an ordinary request joins it
 */
export const createDemoLive = ({
	http,
	secrets,
}: DemoLiveOptions): DemoLive => {
	const held = new Map<string, Held>();
	/** The ones that are being opened, by what gives up on them. */
	const opening = new Map<string, () => void>();

	/** Puts the variables in a text, and the name of each secret in its place. */
	const fillerOf = (variables: Readonly<Record<string, string>>) => {
		const settings = http();
		const values: Partial<Record<string, string>> = {
			...settings.variables,
			...settings.environments.find(
				({ name }) => name === settings.activeEnvironment,
			)?.variables,
			...variables,
		};

		return (text: string) => {
			let filled = text;

			for (let depth = 0; depth < 3; depth += 1)
				filled = filled.replaceAll(
					NAMED,
					(whole: string, name: string) => values[name] ?? whole,
				);

			return filled.replaceAll(SECRET, (_whole, name: string) => {
				if (!secrets().has(name))
					throw new Error(`there is no secret called ${name}`);

				return `[secret:${name}]`;
			});
		};
	};

	const start = (
		{ id, pane = '' }: Pick<HttpRun, 'id' | 'pane'>,
		entry: HttpEntry,
		url: string,
		fill: (text: string) => string,
		tell: Tell,
	) => {
		const timers = new Set<ReturnType<typeof setInterval>>();
		let number = 0;
		let isOver = false;
		const say = (message: Partial<LiveMessage>) => {
			if (isOver) return;

			const text = message.text ?? '';

			number += 1;
			tell([
				{
					at: Date.now(),
					details: [],
					isCut: false,
					kind: 'text',
					label: '',
					number,
					redacted: text.split('[secret:').length - 1,
					size: new TextEncoder().encode(text).length,
					way: 'in',
					...message,
					text,
					type: 'message',
				},
			]);
		};
		const stop = (end: LiveEnd) => {
			if (isOver) return;

			isOver = true;
			for (const timer of timers) clearInterval(timer);
			held.delete(id);
			tell([{ ...end, type: 'closed' }]);
		};
		const later = (work: () => void, time = 40) => {
			timers.add(
				setTimeout(() => {
					if (!isOver) work();
				}, time),
			);
		};
		const every = (work: (turn: number) => void) => {
			let turn = 0;

			timers.add(
				setInterval(() => {
					turn += 1;
					work(turn);
				}, EVERY),
			);
		};
		const speak = SPEAK[entry.method] ?? speakSse;
		const send = speak({
			entry,
			every,
			later,
			say,
			stop,
			url,
			open: (details) => {
				held.get(id)?.stop(byYou());
				tell([{ details, type: 'open', url }]);
			},
		});

		held.set(id, {
			pane,
			stop,
			send: (message) => {
				send({
					...message,
					event: fill(message.event ?? ''),
					topic: fill(message.topic ?? ''),
					text: message.isBinary
						? (message.text ?? '')
						: fill(message.text ?? ''),
				});
			},
		});

		for (const [index, message] of entry.messages.entries())
			later(
				() => {
					held.get(id)?.send(outgoingOf(entry, message));
				},
				30 + index * (message.waits ? 200 : 50),
			);

		if (/\/flood\b/u.test(url))
			later(() => {
				number += FLOOD.lost;
				tell([
					{
						bytes: FLOOD.lost * 12,
						messages: FLOOD.lost,
						type: 'dropped',
					},
				]);
				for (let turn = 0; turn < FLOOD.told; turn += 1)
					say({ text: `{"turn":${FLOOD.lost + turn}}` });
			});
	};

	/** The request of a run, with its address filled in. */
	const read = ({ index, text }: HttpRun) => {
		const { requests, variables } = parseHttpFile(text);
		const entry = requests[index];

		if (!entry) throw new Error('there is no such request in the file');

		const fill = fillerOf(variables);

		return { entry, fill, index };
	};

	const stepOf = (
		{ entry, index }: ReturnType<typeof read>,
		change: Partial<HttpStep>,
	): HttpStep => ({
		error: null,
		index,
		logs: [],
		name: entry.name,
		response: null,
		reused: false,
		saved: [],
		sent: null,
		tests: [],
		...change,
	});

	return {
		live: {
			close: (id) => {
				opening.get(id)?.();
				held.get(id)?.stop(byYou());

				return Promise.resolve();
			},
			open: async (run, onEvent) => {
				const asked = read(run);
				const { entry, fill } = asked;
				let sent: HttpStep['sent'] = null;

				try {
					const url = withScheme(
						fill(entry.url),
						/^(?:localhost|127\.)/u.test(fill(entry.url)),
					);

					sent = {
						method: entry.method,
						url,
						headers: entry.headers
							.filter(({ isOff, name }) => !isOff && name !== '')
							.map(({ name, value }) => [name, fill(value)]),
					};

					await new Promise<void>((resolve, reject) => {
						const timer = setTimeout(
							resolve,
							/\/slow\b/u.test(url) ? 30_000 : OPENING,
						);

						opening.set(run.id, () => {
							clearTimeout(timer);
							reject(new Error('it was cancelled'));
						});
					});

					if (/\/missing\b/u.test(url))
						throw new Error(
							`could not connect to ${new URL(url).host}: it was refused`,
						);

					start(run, entry, url, fill, onEvent);

					return { isOpen: true, steps: [stepOf(asked, { sent })] };
				} catch (error) {
					return {
						isOpen: false,
						steps: [
							stepOf(asked, {
								sent,
								error:
									error instanceof Error
										? error.message
										: String(error),
							}),
						],
					};
				} finally {
					opening.delete(run.id);
				}
			},
			send: async (id, message) => {
				const one = held.get(id);

				if (!one) throw new Error('the connection is closed');

				await Promise.resolve();
				one.send(message);
			},
			services: async (run) => {
				const { entry, fill } = read(run);

				await new Promise((resolve) => setTimeout(resolve, OPENING));

				if (/missing\b/u.test(fill(entry.url)))
					throw new Error(
						'the server does not tell of its services: name its .proto with # @proto',
					);

				return structuredClone(SERVICES);
			},
		},
		follow: (run, url, onLive) => {
			const { entry, fill } = read(run);

			// it only listens, whatever the request was
			start(
				run,
				{ ...entry, messages: [], method: 'SSE' },
				url,
				fill,
				onLive,
			);
		},
	};
};
