import { describe, expect, test } from 'vitest';
import { type HttpConfig } from '../../../ipc/ipc.model.ts';
import { cookiesOf, isProxyUrl, isSite, networkOf } from './network.model.ts';

const http: HttpConfig = {
	activeEnvironment: '',
	environments: [],
	variables: {},
};

describe('the settings of the network', () => {
	test('what is not said is as the core takes it', () => {
		expect(networkOf(http).proxy.mode).toBe('system');
		expect(cookiesOf(http)).toStrictEqual({ enabled: true, keep: false });
		expect(
			cookiesOf({ ...http, cookies: { enabled: false, keep: true } }),
		).toStrictEqual({ enabled: false, keep: true });
	});

	test('a site is a host, with a port or without it', () => {
		for (const site of [
			'a.example.com',
			'a.example.com:8443',
			'*.example.com',
			'[::1]:9',
			'10.0.0.1',
		])
			expect(isSite(site), site).toBe(true);
		for (const other of [
			'',
			'*',
			'https://a.org',
			'a.org/x',
			'a@b',
			'a.org:99999',
		])
			expect(isSite(other), other).toBe(false);
	});

	test('a proxy is an address with nobody in it', () => {
		for (const url of [
			'proxy:3128',
			'http://proxy:3128',
			'https://proxy/',
			'socks5://[::1]:1080',
		])
			expect(isProxyUrl(url), url).toBe(true);
		for (const other of ['', 'ftp://x', 'http://a:b@x', 'http://x/path'])
			expect(isProxyUrl(other), other).toBe(false);
	});
});
