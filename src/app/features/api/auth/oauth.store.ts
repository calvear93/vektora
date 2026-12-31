import { atom } from 'jotai';
import {
	type DeviceCode,
	type HttpConfig,
	type OauthConfig,
	type TokenInfo,
} from '../../../ipc/ipc.model.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { updateConfigAtom } from '../../../store/config.store.ts';

/** The form of a token: the one it edits, or a new one. */
export interface OauthAsk {
	/** The environment it is of; empty for every one. */
	environment: string;
	/** The one that is edited; nothing for a new one. */
	name?: string;
	/** Told the name it was kept with. */
	onSaved?: (name: string) => void;
}

/** The form of a token of OAuth 2; nothing while it is closed. */
export const oauthAskAtom = atom<OauthAsk | null>(null);

/** How the tokens of an environment are; nothing before they were asked for. */
export const tokensAtom = atom<Readonly<Record<string, readonly TokenInfo[]>>>(
	{},
);

/** Who is being waited for to log in, and the code to write when there is one. */
export const loginsAtom = atom<
	Readonly<Record<string, { code?: DeviceCode; isStopped?: boolean }>>
>({});

/**
 * What tells a token from the ones of the same name of other environments.
 *
 * @param environment - its environment; empty for none
 * @param name - its name
 *
 * @returns its key
 */
export const tokenKey = (environment: string, name: string) =>
	`${environment}\n${name}`;

/** Asks how the tokens of an environment are. */
export const loadTokensAtom = atom(
	null,
	async (_get, set, environment: string) => {
		const tokens = await ipc()
			.oauth.list(environment)
			.catch(() => []);

		set(tokensAtom, (held) => ({ ...held, [environment]: tokens }));
	},
);

/** Logs in for a token. It fails when nobody does, and says why. */
export const loginAtom = atom(
	null,
	async (
		get,
		set,
		{ environment, name }: { environment: string; name: string },
	) => {
		const key = tokenKey(environment, name);

		if (get(loginsAtom)[key]) return;

		set(loginsAtom, (held) => ({ ...held, [key]: {} }));

		const quiet = await ipc().oauth.onDevice((code) => {
			if (code.environment === environment && code.name === name)
				set(loginsAtom, (held) =>
					held[key] ? { ...held, [key]: { code } } : held,
				);
		});

		try {
			await ipc().oauth.login(environment, name);
		} catch (error) {
			// who stops it knows why it did not end
			if (!get(loginsAtom)[key]?.isStopped) throw error;
		} finally {
			quiet();
			set(loginsAtom, ({ [key]: _gone, ...others }) => others);
			await set(loadTokensAtom, environment);
		}
	},
);

/** Stops waiting for somebody to log in. */
export const stopLoginAtom = atom(
	null,
	async (
		_get,
		set,
		{ environment, name }: { environment: string; name: string },
	) => {
		const key = tokenKey(environment, name);

		set(loginsAtom, (held) =>
			held[key]
				? { ...held, [key]: { ...held[key], isStopped: true } }
				: held,
		);
		await ipc().oauth.cancel(environment, name);
	},
);

/** Forgets a token: the next request that needs it asks for a login. */
export const forgetTokenAtom = atom(
	null,
	async (
		_get,
		set,
		{ environment, name }: { environment: string; name: string },
	) => {
		await ipc().oauth.forget(environment, name);
		await set(loadTokensAtom, environment);
	},
);

/** The tokens of a place of the settings, changed. */
const withTokens = (
	http: HttpConfig,
	environment: string,
	edit: (tokens: readonly OauthConfig[]) => OauthConfig[],
): HttpConfig =>
	environment === ''
		? { ...http, auth: edit(http.auth ?? []) }
		: {
				...http,
				environments: http.environments.map((one) =>
					one.name === environment
						? { ...one, auth: edit(one.auth ?? []) }
						: one,
				),
			};

/**
 * Puts a token in the settings, in the place of the one it was.
 *
 * @param http - the settings of the requests
 * @param token - the token
 * @param environment - where it goes; empty for every environment
 * @param before - where it was, and what it was called; nothing for a new one
 * @param before.environment - where it was
 * @param before.name - what it was called
 *
 * @returns the settings
 */
export const putToken = (
	http: HttpConfig,
	token: OauthConfig,
	environment: string,
	before?: { environment: string; name: string },
) => {
	const isHere = before?.environment === environment;
	const without =
		before && !isHere
			? withTokens(http, before.environment, (tokens) =>
					tokens.filter(({ name }) => name !== before.name),
				)
			: http;

	return withTokens(without, environment, (tokens) =>
		isHere && tokens.some(({ name }) => name === before.name)
			? tokens.map((one) => (one.name === before.name ? token : one))
			: [...tokens, token],
	);
};

/** Takes a token out of the settings, and forgets it. */
export const removeTokenAtom = atom(
	null,
	async (
		_get,
		set,
		{ environment, name }: { environment: string; name: string },
	) => {
		await ipc()
			.oauth.forget(environment, name)
			.catch(() => undefined);
		await set(updateConfigAtom, (config) => ({
			...config,
			http: withTokens(config.http, environment, (tokens) =>
				tokens.filter((one) => one.name !== name),
			),
		}));
	},
);
