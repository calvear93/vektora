import { type LiveMethod } from '../../viewers/http/http.model.ts';
import { type Section } from '../../viewers/http/http.store.ts';

const HTTP: readonly Section[] = [
	'params',
	'headers',
	'auth',
	'body',
	'before',
	'after',
	'options',
];

const LIVE: Readonly<Record<LiveMethod, readonly Section[]>> = {
	GRPC: ['service', 'messages', 'headers', 'auth', 'before', 'options'],
	MQTT: ['messages', 'headers', 'before'],
	SOCKETIO: ['messages', 'params', 'headers', 'auth', 'before'],
	SSE: ['params', 'headers', 'auth', 'before'],
	WEBSOCKET: ['messages', 'params', 'headers', 'auth', 'before'],
};

/**
 * The parts of a request, by what it speaks.
 *
 * @param method - its method, as the file has it
 *
 * @returns its parts, in the order they are shown
 */
export const sectionsOf = (method: string) =>
	(LIVE as Partial<Record<string, readonly Section[]>>)[method] ?? HTTP;
