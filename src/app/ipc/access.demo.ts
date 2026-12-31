import {
	type Cookie,
	type CookieKey,
	type CookiesBridge,
	type DeviceCode,
	type HttpConfig,
	type NetworkBridge,
	type OauthBridge,
	type TokenInfo,
} from './ipc.model.ts';

const isSame = (one: CookieKey, other: CookieKey) =>
	one.name === other.name &&
	one.domain === other.domain &&
	one.path === other.path;

/** How long the demo takes to log in, as if somebody did. */
const LOGIN = 600;

const HOUR = 3600;

/**
 * What the requests of the browser preview go with: cookies held in memory, tokens that are
 * only a mark of having logged in, and certificates nobody reads.
 *
 * @param http - the settings of the requests, as they are now
 *
 * @returns the bridges, and what the runner of the preview asks of them
 */
export const createDemoAccess = (http: () => HttpConfig) => {
	const jars = new Map<string, Cookie[]>();
	const logged = new Map<string, number>();
	const accepted = new Set<string>();
	const passwords = new Set<string>();
	const waiting = new Map<string, () => void>();
	const devices = new Set<(code: DeviceCode) => void>();
	const keyOf = (environment: string, name: string) =>
		`${environment}\n${name}`;
	const jarOf = (environment: string) =>
		jars.get(environment) ?? [
			{
				domain: 'api.example.com',
				hostOnly: true,
				httpOnly: true,
				name: 'session',
				path: '/',
				sameSite: 'Lax',
				secure: true,
				value: 'demo-session-value',
			},
		];
	const change = (
		environment: string,
		edit: (cookies: Cookie[]) => Cookie[],
	) => {
		const cookies = edit(jarOf(environment)).toSorted((a, b) =>
			keyOf(a.domain, a.name).localeCompare(keyOf(b.domain, b.name)),
		);

		jars.set(environment, cookies);

		return Promise.resolve(structuredClone(cookies));
	};
	const tokensOf = (environment: string) => {
		const { auth = [], environments } = http();
		const own =
			environments.find(({ name }) => name === environment)?.auth ?? [];

		return [
			...own,
			...auth.filter(({ name }) => !own.some((one) => one.name === name)),
		];
	};
	const infoOf = (environment: string, name: string): TokenInfo => {
		const ends = logged.get(keyOf(environment, name));

		return {
			name,
			scope: '',
			status: ends === undefined ? 'missing' : 'ready',
			...(ends !== undefined && { ends }),
		};
	};

	const cookies: CookiesBridge = {
		list: (environment) => change(environment, (all) => all),
		clear: (environment, domain) =>
			change(environment, (all) =>
				all.filter(
					(one) => domain !== undefined && one.domain !== domain,
				),
			),
		remove: (environment, cookie) =>
			change(environment, (all) =>
				all.filter((one) => !isSame(one, cookie)),
			),
		save: (environment, cookie, before = cookie) =>
			cookie.name.trim() === ''
				? Promise.reject(new Error('a cookie needs a name'))
				: change(environment, (all) => [
						...all.filter(
							(one) =>
								!isSame(one, before) && !isSame(one, cookie),
						),
						cookie,
					]),
	};

	const oauth: OauthBridge = {
		cancel: (environment, name) => {
			waiting.get(keyOf(environment, name))?.();

			return Promise.resolve();
		},
		forget: (environment, name) => {
			logged.delete(keyOf(environment, name));

			return Promise.resolve();
		},
		list: (environment) =>
			Promise.resolve(
				tokensOf(environment).map(({ name }) =>
					infoOf(environment, name),
				),
			),
		login: async (environment, name) => {
			const key = keyOf(environment, name);
			const token = tokensOf(environment).find(
				(one) => one.name === name,
			);

			if (!token)
				throw new Error(`there is no token of OAuth 2 called ${name}`);
			if (token.grant === 'deviceCode')
				for (const tell of devices)
					tell({
						environment,
						name,
						seconds: 300,
						url: 'https://auth.example.com/device',
						userCode: 'WXYZ-1234',
					});

			await new Promise<void>((resolve, reject) => {
				const timer = setTimeout(resolve, LOGIN);

				waiting.set(key, () => {
					clearTimeout(timer);
					reject(new Error('it was cancelled'));
				});
			}).finally(() => waiting.delete(key));
			logged.set(key, Math.floor(Date.now() / 1000) + HOUR);

			return infoOf(environment, name);
		},
		onDevice: (handler) => {
			devices.add(handler);

			return Promise.resolve(() => {
				devices.delete(handler);
			});
		},
	};

	const certificateOf = (subject: string, fingerprint: string) => ({
		ends: 1_924_992_000,
		fingerprint,
		isAccepted: accepted.has(fingerprint),
		issuer: 'CN=Example Root CA',
		starts: 1_704_067_200,
		subject,
	});

	const network: NetworkBridge = {
		// what is given is taken and dropped: the preview keeps none
		setPassphrase: () => Promise.resolve(),
		accept: (fingerprints, isAccepted) => {
			for (const one of fingerprints)
				if (isAccepted) accepted.add(one);
				else accepted.delete(one);

			return Promise.resolve();
		},
		authorities: () =>
			Promise.resolve([
				certificateOf('CN=Example Root CA', 'a1b2c3d4'.repeat(8)),
			]),
		certificate: ({ site }) =>
			Promise.resolve(certificateOf(`CN=${site}`, '0f1e2d3c'.repeat(8))),
		hasProxyPassword: ({ url, user }) =>
			Promise.resolve(passwords.has(keyOf(url, user))),
		setProxyPassword: ({ url, user }, password) => {
			if (password === '') passwords.delete(keyOf(url, user));
			else passwords.add(keyOf(url, user));

			return Promise.resolve();
		},
	};

	return {
		cookies,
		network,
		oauth,
		cookiesOf: (environment: string, url: string) =>
			http().cookies?.enabled === false || !URL.canParse(url)
				? []
				: jarOf(environment)
						.filter(
							({ domain }) => domain === new URL(url).hostname,
						)
						.map(({ name }) => name),
		hasToken: (environment: string, name: string) =>
			logged.has(keyOf(environment, name)),
	};
};
