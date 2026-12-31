import {
	type LiveDetails,
	type LiveEnd,
	type LiveEvent,
	type LiveMessage,
} from '../../../ipc/ipc.model.ts';
import { type LiveMethod } from '../../viewers/http/http.model.ts';

/** How many messages of a connection are held, and how much they may take. */
export const MOST_MESSAGES = 5000;
export const MOST_BYTES = 20_000_000;

/** What is said over a connection, and what became of it. */
export interface LiveLog {
	/** How much the messages that are held take. */
	bytes: number;
	/** What the other side said as it opened. */
	details: LiveDetails;
	/** How many are not here: they did not fit, or came faster than they were told. */
	dropped: number;
	messages: readonly LiveMessage[];
	/** How many came, and how many went, also of the ones that are not here. */
	received: number;
	sent: number;
	/** When it opened. */
	openedAt?: number;
	end?: LiveEnd;
	url: string;
}

/** A connection that said nothing yet. */
export const EMPTY_LOG: LiveLog = {
	bytes: 0,
	details: [],
	dropped: 0,
	messages: [],
	received: 0,
	sent: 0,
	url: '',
};

/** How much a message takes here: its text, whatever it had on the way. */
const weightOf = ({ text }: LiveMessage) => text.length;

/**
 * Adds what a connection says to what is held of it. The oldest messages give way to
 * the new ones, and are counted.
 *
 * @param log - what is held
 * @param events - what it said, in order
 * @param now - the time it is
 *
 * @returns what is held now
 */
export const addEvents = (
	log: LiveLog,
	events: readonly LiveEvent[],
	now: number,
): LiveLog => {
	const next = { ...log };
	const added: LiveMessage[] = [];

	for (const event of events)
		if (event.type === 'open') {
			next.url = event.url;
			next.details = event.details;
			next.openedAt = now;
		} else if (event.type === 'dropped') next.dropped += event.messages;
		else if (event.type === 'closed') {
			const { type: _type, ...end } = event;

			next.end = end;
		} else {
			const { type: _type, ...message } = event;

			added.push(message);
			next.bytes += weightOf(message);
			if (message.kind !== 'control')
				if (message.way === 'in') next.received += 1;
				else next.sent += 1;
		}

	if (added.length === 0) return next;

	const messages = [...log.messages, ...added];
	let from = Math.max(messages.length - MOST_MESSAGES, 0);

	for (const message of messages.slice(0, from))
		next.bytes -= weightOf(message);

	// the last one stays, whatever it takes
	while (next.bytes > MOST_BYTES && from < messages.length - 1) {
		next.bytes -= messages[from] ? weightOf(messages[from]) : 0;
		from += 1;
	}

	next.dropped += from;
	next.messages = messages.slice(from);

	return next;
};

/** Which messages are looked at. */
export type LiveWay = 'all' | 'in' | 'out';

/**
 * The messages that are looked for.
 *
 * @param messages - all of them
 * @param query - what they have to say: in their text or in what they go by
 * @param way - whether only what came, or what went
 *
 * @returns the ones there are
 */
export const findMessages = (
	messages: readonly LiveMessage[],
	query: string,
	way: LiveWay = 'all',
) => {
	const wanted = query.trim().toLowerCase();

	return wanted === '' && way === 'all'
		? messages
		: messages.filter(
				(message) =>
					(way === 'all' || message.way === way) &&
					`${message.label}\n${message.text}`
						.toLowerCase()
						.includes(wanted),
			);
};

/**
 * A message in one line, for its row.
 *
 * @param message - the message
 *
 * @returns the start of it, with no line breaks
 */
export const lineOf = ({ text }: LiveMessage) =>
	text.slice(0, 400).replaceAll(/\s+/gu, ' ').trim();

/**
 * The messages as a file with one JSON object to a line.
 *
 * @param messages - the messages
 *
 * @returns the text of the file
 */
export const exportMessages = (messages: readonly LiveMessage[]) =>
	messages
		.map(({ at, details, isCut, kind, label, size, text, way }) =>
			JSON.stringify({
				at: new Date(at).toISOString(),
				way,
				kind,
				...(label && { label }),
				...(details.length > 0 && {
					details: Object.fromEntries(details),
				}),
				size,
				...(isCut && { isCut }),
				text,
			}),
		)
		.join('\n')
		.concat('\n');

/** What a protocol lets be sent once it is open. */
export type Composer = 'event' | 'message' | 'none' | 'stream' | 'topic';

/**
 * How messages are written for a protocol.
 *
 * @param method - what the request speaks
 *
 * @returns the kind of form they need
 */
export const composerOf = (method: LiveMethod): Composer =>
	(
		({
			GRPC: 'stream',
			MQTT: 'topic',
			SOCKETIO: 'event',
			SSE: 'none',
			WEBSOCKET: 'message',
		}) as const
	)[method];

/** A message kept in a file, as the field it is written from again takes it. */
export interface SavedMessage {
	isRetained: boolean;
	/** The topic of MQTT, or the event of Socket.IO; empty when it says none. */
	name: string;
	qos: number;
	text: string;
	wantsAck: boolean;
}

const PLAIN: Omit<SavedMessage, 'text'> = {
	isRetained: false,
	name: '',
	qos: 0,
	wantsAck: false,
};

/** The name an event starts with, and what follows it: `["name", …`. */
const EVENT = /^\[\s*(?<name>"(?:[^"\\]|\\.)*")\s*(?<next>[,\]])/u;

/**
 * Reads a message kept in a file as the core does when it sends it: the first line of
 * one of MQTT is its topic, with how it goes (`a/b qos=1 retain`), and one of Socket.IO
 * is `["event", argument, …]`, after `ack` when it asks to be confirmed.
 *
 * @param kind - what is written to send it
 * @param saved - the message, as the file has it
 *
 * @returns what each field of the form takes
 */
export const readSaved = (kind: Composer, saved: string): SavedMessage => {
	if (kind === 'topic') {
		const end = saved.indexOf('\n');
		const words = (end === -1 ? saved : saved.slice(0, end))
			.trim()
			.split(/\s+/u);
		let { isRetained, qos } = PLAIN;

		// from the end: a topic may have blanks in it
		while (words.length > 1) {
			const word = words.at(-1)?.toLowerCase() ?? '';

			if (word === 'retain') isRetained = true;
			else if (/^qos=[012]$/u.test(word)) qos = Number(word.slice(4));
			else break;

			words.pop();
		}

		return {
			...PLAIN,
			isRetained,
			name: words.join(' '),
			qos,
			text: end === -1 ? '' : saved.slice(end + 1),
		};
	}

	if (kind === 'event') {
		const wantsAck = /^ack(?=\s|\[)/u.test(saved);
		const text = (wantsAck ? saved.slice(3) : saved).trim();
		const event = EVENT.exec(text);
		const { name = '', next = '' } = event?.groups ?? {};

		if (!event) return { ...PLAIN, text, wantsAck };

		const rest = text.slice(event[0].length).trim();

		return {
			...PLAIN,
			name: JSON.parse(name) as string,
			// its arguments stay a list, as they were written
			text: next === ']' || rest === ']' ? '' : `[${rest}`,
			wantsAck,
		};
	}

	return { ...PLAIN, text: saved };
};
