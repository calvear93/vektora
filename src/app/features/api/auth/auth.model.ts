import { type HttpAuth } from '../../viewers/http/http.model.ts';

/** A way for a request to say who it is, as it is picked. */
export type AuthKind = Exclude<HttpAuth['kind'], 'unknown'>;

/** The ways there are, in the order they are offered. */
export const AUTH_KINDS: readonly AuthKind[] = [
	'none',
	'bearer',
	'basic',
	'oauth2',
	'digest',
	'aws',
];

/** What stays open and does not begin with a request the core signs. */
const UNSIGNED = new Set(['GRPC', 'SOCKETIO', 'WEBSOCKET']);

/**
 * The ways a request may say who it is, by its method: Digest and the signature of AWS are
 * only for http and the events of a server, and MQTT has options of its own, as the core
 * says.
 *
 * @param method - the method, or the protocol in its place
 *
 * @returns the ways
 */
export const authKindsOf = (method: string): readonly AuthKind[] => {
	if (method === 'MQTT') return ['none'];

	return UNSIGNED.has(method)
		? AUTH_KINDS.filter((kind) => kind !== 'aws' && kind !== 'digest')
		: AUTH_KINDS;
};

/**
 * A way with nothing written in it yet.
 *
 * @param kind - the way
 *
 * @returns who one says one is
 */
export const emptyAuth = (kind: AuthKind): HttpAuth => {
	switch (kind) {
		case 'aws':
			return {
				accessKey: '',
				kind,
				region: '',
				secretKey: '',
				service: '',
				session: '',
			};
		case 'basic':
		case 'digest':
			return { kind, password: '', user: '' };
		case 'bearer':
			return { kind, token: '' };
		case 'none':
			return { kind };
		case 'oauth2':
			return { kind, name: '' };
	}
};

/**
 * Whether it says enough to be written in the file: a blank in what the file tells apart
 * by blanks, or nothing where there has to be something, is read as something else.
 *
 * @param auth - who one says one is
 *
 * @returns whether it does
 */
export const isAuthWhole = (auth: HttpAuth) => {
	// what is between braces is a name, with blanks or without them
	const isWord = (text: string) =>
		/^(?:\{\{[^{}]*\}\}|[^\s{}])+$/u.test(text);

	switch (auth.kind) {
		case 'aws':
			return (
				[
					auth.accessKey,
					auth.secretKey,
					auth.region,
					auth.service,
				].every(isWord) &&
				(auth.session === '' || isWord(auth.session))
			);
		case 'basic':
		case 'digest':
			return isWord(auth.user);
		case 'bearer':
			return auth.token.trim() !== '';
		case 'none':
			return true;
		case 'oauth2':
			return auth.name.trim() !== '';
		case 'unknown':
			return false;
	}
};
