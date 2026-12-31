import { createDemoAccess } from './access.demo.ts';
import { createDemoHttp } from './http.demo.ts';
import {
	type CollectionsBridge,
	type CookiesBridge,
	type HttpBridge,
	type HttpConfig,
	type LiveBridge,
	type NetworkBridge,
	type OauthBridge,
	type Secret,
	type SecretsBridge,
} from './ipc.model.ts';
import { createDemoLive } from './live.demo.ts';
import { createDemoCollections } from './run-collection.demo.ts';

/**
 * The secrets and the broker of the browser preview: names and hosts held in memory,
 * values taken and dropped, and requests answered by an echo.
 *
 * @param http - the settings of the requests, as they are now
 *
 * @returns the bridges
 */
export const createDemoSecrets = (
	http: () => HttpConfig,
): {
	collections: CollectionsBridge;
	cookies: CookiesBridge;
	http: HttpBridge;
	live: LiveBridge;
	network: NetworkBridge;
	oauth: OauthBridge;
	secrets: SecretsBridge;
} => {
	const secrets = new Map<string, Secret>([
		[
			'API_TOKEN',
			{
				allowedHosts: ['api.example.com'],
				allowRun: false,
				name: 'API_TOKEN',
				note: 'The token of the demo service',
			},
		],
	]);

	const { follow, live } = createDemoLive({ http, secrets: () => secrets });

	const { cookies, cookiesOf, hasToken, network, oauth } =
		createDemoAccess(http);
	const runner = createDemoHttp({
		cookiesOf,
		follow,
		hasToken,
		http,
		secrets: () => secrets,
	});

	return {
		cookies,
		http: runner,
		live,
		network,
		oauth,
		collections: createDemoCollections({
			run: runner.run,
			environment: () => http().activeEnvironment,
		}),
		secrets: {
			delete: (name) => {
				secrets.delete(name);

				return Promise.resolve();
			},
			list: () =>
				Promise.resolve(
					[...secrets.values()]
						.toSorted((a, b) => a.name.localeCompare(b.name))
						.map((secret) => ({ ...secret, hasValue: true })),
				),
			// the value is taken and dropped: the preview keeps none
			save: (secret) => {
				secrets.set(secret.name, secret);

				return Promise.resolve();
			},
		},
	};
};
