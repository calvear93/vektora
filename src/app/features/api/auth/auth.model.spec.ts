import { describe, expect, test } from 'vitest';
import { parseHttpFile } from '../../viewers/http/http.model.ts';
import { setAuth } from '../../viewers/http/http-edit.model.ts';
import {
	AUTH_KINDS,
	authKindsOf,
	emptyAuth,
	isAuthWhole,
} from './auth.model.ts';

describe('who a request says it is', () => {
	test('each way begins empty, and only nobody is whole', () => {
		expect(
			AUTH_KINDS.filter((kind) => isAuthWhole(emptyAuth(kind))),
		).toStrictEqual(['none']);
	});

	test('what is whole is read back as it is', () => {
		for (const auth of [
			{ kind: 'basic', password: 'with blanks', user: '{{ my user }}' },
			{ kind: 'bearer', token: 'a b' },
			{
				accessKey: 'AK',
				kind: 'aws',
				region: '{{ region }}',
				secretKey: '{{ secret:KEY }}',
				service: 's3',
				session: '',
			},
		] as const) {
			expect(isAuthWhole(auth)).toBe(true);
			expect(
				parseHttpFile(setAuth('GET http://x', 0, auth)).requests[0]
					?.auth,
			).toStrictEqual(auth);
		}
	});

	test('a user with a blank is not one', () => {
		expect(isAuthWhole({ kind: 'digest', password: '', user: 'a b' })).toBe(
			false,
		);
		expect(isAuthWhole({ kind: 'unknown', text: 'x' })).toBe(false);
	});

	test('what stays open is not signed', () => {
		expect(authKindsOf('WEBSOCKET')).not.toContain('digest');
		expect(authKindsOf('MQTT')).toStrictEqual(['none']);
		expect(authKindsOf('SSE')).toContain('digest');
		expect(authKindsOf('GET')).toBe(AUTH_KINDS);
	});
});
