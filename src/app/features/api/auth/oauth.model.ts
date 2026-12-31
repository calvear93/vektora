import {
	type HttpConfig,
	type OauthConfig,
	type TokenInfo,
} from '../../../ipc/ipc.model.ts';

/** The ways to get a token, in the order they are offered. */
export const GRANTS: ReadonlyArray<OauthConfig['grant']> = [
	'authorizationCode',
	'clientCredentials',
	'deviceCode',
];

/**
 * A token with nothing written yet.
 *
 * @param name - what requests name it by
 *
 * @returns its settings
 */
export const newOauth = (name: string): OauthConfig => ({
	authorizationUrl: '',
	clientId: '',
	clientSecret: '',
	credentialsIn: 'header',
	deviceUrl: '',
	grant: 'authorizationCode',
	hosts: [],
	name,
	parameters: {},
	redirectUrl: '',
	scope: '',
	tokenUrl: '',
});

/** The fields only some ways to get a token use. */
const OWN: Partial<Record<keyof OauthConfig, OauthConfig['grant']>> = {
	authorizationUrl: 'authorizationCode',
	deviceUrl: 'deviceCode',
	redirectUrl: 'authorizationCode',
};

/**
 * Whether a field is of a way to get a token.
 *
 * @param grant - the way
 * @param field - the field
 *
 * @returns whether it is asked for
 */
export const usesField = (
	grant: OauthConfig['grant'],
	field: keyof OauthConfig,
) => (OWN[field] ?? grant) === grant;

/** `{{name}}` stands for something that is only known when it is used. */
const NAMED = /\{\{[^{}]*\}\}/u;

const isSafeUrl = (text: string) => {
	if (NAMED.test(text)) return true;
	if (!URL.canParse(text)) return false;

	const { hostname, protocol } = new URL(text);

	return (
		protocol === 'https:' ||
		(protocol === 'http:' &&
			(hostname === 'localhost' ||
				hostname === '[::1]' ||
				/^127(?:\.\d+){3}$/u.test(hostname)))
	);
};

/**
 * The fields of a token that have to be written otherwise. The core looks at them again,
 * with the variables in, before anything is sent.
 *
 * @param token - its settings
 *
 * @returns the fields
 */
export const oauthProblems = (token: OauthConfig) => {
	const isMissing: Partial<Record<keyof OauthConfig, boolean>> = {
		authorizationUrl: !isSafeUrl(token.authorizationUrl),
		clientId: token.clientId.trim() === '',
		// it is named, never written
		clientSecret:
			token.clientSecret === ''
				? token.grant === 'clientCredentials'
				: !/^\{\{\s*[\w\-.:]+\s*\}\}$/u.test(token.clientSecret),
		deviceUrl: !isSafeUrl(token.deviceUrl),
		hosts: token.hosts.every((host) => host.trim() === ''),
		name: token.name.trim() === '',
		redirectUrl:
			token.redirectUrl !== '' &&
			!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?:\/[^#?]*)?$/u.test(
				token.redirectUrl,
			) &&
			!NAMED.test(token.redirectUrl),
		tokenUrl: !isSafeUrl(token.tokenUrl),
	};

	return (Object.keys(isMissing) as Array<keyof OauthConfig>).filter(
		(field) => isMissing[field] === true && usesField(token.grant, field),
	);
};

/**
 * The tokens an environment may use: its own, and the ones of all of them it does not
 * write itself.
 *
 * @param http - the settings of the requests
 * @param environment - its name; empty for none
 *
 * @returns their settings, each with whether it is of all of them
 */
export const oauthsOf = (http: HttpConfig, environment: string) => {
	const own =
		http.environments.find(({ name }) => name === environment)?.auth ?? [];

	return [
		...own.map((token) => ({ isShared: false, token })),
		...(http.auth ?? [])
			.filter(({ name }) => !own.some((one) => one.name === name))
			.map((token) => ({ isShared: true, token })),
	];
};

/**
 * Whether a token asks for somebody to log in before a request may go with it.
 *
 * @param info - how it is
 *
 * @returns whether it does
 */
export const needsLogin = ({ status }: TokenInfo) =>
	status === 'ended' || status === 'missing';
