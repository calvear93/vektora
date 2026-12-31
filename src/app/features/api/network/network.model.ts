import {
	type CookiesConfig,
	type HttpConfig,
	type NetworkConfig,
} from '../../../ipc/ipc.model.ts';

/**
 * How the requests leave this machine, whole: what the settings do not say is as the core
 * takes it.
 *
 * @param http - the settings of the requests
 *
 * @returns the settings of the network
 */
export const networkOf = ({ network }: HttpConfig): NetworkConfig => ({
	authorities: [],
	certificates: [],
	insecureSites: [],
	proxy: { exclusions: [], mode: 'system', url: '', user: '' },
	...network,
});

/**
 * What is done with the cookies, whole.
 *
 * @param http - the settings of the requests
 *
 * @returns their settings
 */
export const cookiesOf = ({ cookies }: HttpConfig): CookiesConfig => ({
	enabled: true,
	keep: false,
	...cookies,
});

/**
 * Whether a text is a site: `host` or `host:port`, and `*.domain` where many may be.
 *
 * @param text - the text
 *
 * @returns whether it is
 */
export const isSite = (text: string) => {
	const site = text.trim().replace(/^\*\./u, '');

	return (
		/^(?:\[[\d.:a-f]+\]|[^\s#*/:?@[\]]+)(?::\d{1,5})?$/iu.test(site) &&
		URL.canParse(`https://${site}`)
	);
};

/**
 * Whether a text is the address of a proxy. One with a user in it is not: who asks is
 * written apart, and the password is kept in the store of the system.
 *
 * @param text - the text
 *
 * @returns whether it is
 */
export const isProxyUrl = (text: string) => {
	const url = /^[a-z][\da-z]*:\/\//iu.test(text) ? text : `http://${text}`;
	const { rest, scheme } =
		/^(?<scheme>https?|socks[45]?a?h?):\/\/(?<rest>[^\s#/?@]+)\/?$/iu.exec(
			url.trim(),
		)?.groups ?? {};

	return Boolean(scheme) && URL.canParse(`http://${rest}`);
};
