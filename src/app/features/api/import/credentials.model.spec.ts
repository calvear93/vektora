import { describe, expect, test } from 'vitest';
import { isCredentialName, SecretKeeper } from './credentials.model.ts';

describe('what is called as a credential', () => {
	test.each([
		'password',
		'user_password',
		'accessToken',
		'APIKey',
		'api-key',
		'client_secret',
		'X-Auth-Token',
		'contraseña',
		'sessionId',
		'connect.sid',
		'private_key',
	])('%s is one', (name) => {
		expect(isCredentialName(name)).toBe(true);
	});

	test.each([
		'user',
		'key',
		'token_type',
		'tokenUrl',
		'password_policy',
		'passenger',
		'monkey',
		'author',
		'secretName',
		'expires_in',
		'design',
	])('%s is none', (name) => {
		expect(isCredentialName(name)).toBe(false);
	});
});

describe('taking credentials out', () => {
	test('what is a name, an example or a mask stays', () => {
		const keeper = new SecretKeeper('x', []);

		for (const value of ['{{token}}', '', '***', '<password>', 'string'])
			expect(keeper.value(value, 'password')).toBe(value);

		expect(keeper.secrets).toStrictEqual([]);
	});

	test('of a form, an XML and a JSON inside another', () => {
		const keeper = new SecretKeeper('x', []);

		expect(
			keeper.body(
				'a=1&password=abcdefgh1',
				'application/x-www-form-urlencoded',
			),
		).toBe('a=1&password={{secret:X_PASSWORD}}');
		expect(
			keeper.body('<w:Password>abcdefgh2</w:Password>', 'text/xml'),
		).toMatch(/^<w:Password>\{\{secret:\w+\}\}<\/w:Password>$/u);
		expect(
			keeper.body(
				JSON.stringify({
					in: JSON.stringify({ token: 'abcdefgh3' }),
				}),
				'application/json',
			),
		).not.toContain('abcdefgh3');
	});

	test('of a private key, whole', () => {
		const keeper = new SecretKeeper('x', []);
		const key = [
			'-----BEGIN PRIVATE KEY-----',
			'aW52ZW50ZWQ=',
			'-----END PRIVATE KEY-----',
		].join('\n');

		expect(keeper.text(`a ${key} b`)).toBe('a {{secret:X_PRIVATE_KEY}} b');
		expect(keeper.secrets[0]?.value).toBe(key);
	});

	test('one that starts another is not taken for it', () => {
		const keeper = new SecretKeeper('x', []);
		const short = keeper.value('abcdefgh', 'token');
		const long = keeper.value('abcdefgh-more', 'password');

		expect(keeper.known('abcdefgh abcdefgh-more abcdefg')).toBe(
			`${short} ${long} abcdefg`,
		);
	});

	test('one written as an address writes it is found too', () => {
		const keeper = new SecretKeeper('x', []);

		keeper.value('a b/c+d=e', 'token');

		expect(keeper.known('q=a%20b%2Fc%2Bd%3De')).toMatch(
			/^q=\{\{secret:\w+\}\}$/u,
		);
		expect(keeper.secrets.map(({ value }) => value)).toContain(
			'a%20b%2Fc%2Bd%3De',
		);
	});
});
