import { describe, expect, test } from 'vitest';
import { type HttpConfig } from '../../../ipc/ipc.model.ts';
import {
	needsLogin,
	newOauth,
	oauthProblems,
	oauthsOf,
	usesField,
} from './oauth.model.ts';

const whole = {
	...newOauth('main'),
	authorizationUrl: 'https://auth.example.com/authorize',
	clientId: 'me',
	hosts: ['api.example.com'],
	tokenUrl: '{{auth}}/token',
};

describe('the settings of a token', () => {
	test('a new one says what it needs, by the way it is got', () => {
		expect(oauthProblems(newOauth('main'))).toStrictEqual([
			'authorizationUrl',
			'clientId',
			'hosts',
			'tokenUrl',
		]);
		expect(oauthProblems(whole)).toStrictEqual([]);
		expect(
			oauthProblems({ ...whole, grant: 'clientCredentials' }),
		).toStrictEqual(['clientSecret']);
		expect(oauthProblems({ ...whole, grant: 'deviceCode' })).toStrictEqual([
			'deviceUrl',
		]);
	});

	test('nothing goes with no TLS but to this machine, and no secret is written', () => {
		expect(
			oauthProblems({
				...whole,
				authorizationUrl: 'http://auth.example.com',
				clientSecret: 'written',
				redirectUrl: 'http://evil.example/x',
				tokenUrl: 'http://127.0.0.1:9/token',
			}),
		).toStrictEqual(['authorizationUrl', 'clientSecret', 'redirectUrl']);
		expect(
			oauthProblems({
				...whole,
				clientSecret: '{{secret:CLIENT}}',
				redirectUrl: 'http://localhost:8400/callback',
			}),
		).toStrictEqual([]);
	});

	test('some fields are of one way only', () => {
		expect(usesField('deviceCode', 'redirectUrl')).toBe(false);
		expect(usesField('deviceCode', 'tokenUrl')).toBe(true);
	});

	test('that of an environment weighs more than that of all of them', () => {
		const http: HttpConfig = {
			activeEnvironment: 'qa',
			auth: [whole, { ...whole, name: 'other' }],
			environments: [{ auth: [whole], name: 'qa', variables: {} }],
			variables: {},
		};
		const told = (environment: string) =>
			oauthsOf(http, environment).map(
				({ isShared, token }) => `${token.name} ${isShared}`,
			);

		expect(told('qa')).toStrictEqual(['main false', 'other true']);
		expect(told('')).toStrictEqual(['main true', 'other true']);
	});

	test('one that is renewed by itself asks for nobody', () => {
		expect(
			(['ended', 'missing', 'ready', 'renewable'] as const).filter(
				(status) => needsLogin({ name: '', scope: '', status }),
			),
		).toStrictEqual(['ended', 'missing']);
	});
});
