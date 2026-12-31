import { describe, expect, test } from 'vitest';
import { cookiesOf } from './cookies.model.ts';

describe('cookies of an answer', () => {
	test('each header is one, with its rules', () => {
		expect(
			cookiesOf({
				headers: [
					['Content-Type', 'text/html'],
					['Set-Cookie', 'sid=a=b; Path=/; HttpOnly; SameSite=Lax'],
					[
						'set-cookie',
						'x=1; Expires=Wed, 01 Jan 2031 00:00:00 GMT; Max-Age=60',
					],
					['set-cookie', '=nothing'],
				],
			}),
		).toStrictEqual([
			{
				flags: ['HttpOnly', 'SameSite=Lax'],
				name: 'sid',
				path: '/',
				value: 'a=b',
			},
			{ expires: '60 s', flags: [], name: 'x', value: '1' },
		]);
	});
});
