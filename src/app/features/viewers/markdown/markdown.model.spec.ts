import { describe, expect, test } from 'vitest';
import {
	headingId,
	imageKind,
	resolveLink,
	tidyPath,
} from './markdown.model.ts';

const WIN = 'C:\\work\\docs';
const NIX = '/home/me/docs';

describe('resolveLink', () => {
	test('a link to the web goes out', () => {
		expect(resolveLink(WIN, 'https://example.com/a?b#c')).toStrictEqual({
			kind: 'external',
			url: 'https://example.com/a?b#c',
		});
		expect(resolveLink(WIN, 'HTTP://example.com').kind).toBe('external');
		expect(resolveLink(WIN, 'mailto:me@example.com').kind).toBe('external');
	});

	test('a link to a part of the page stays in it', () => {
		expect(resolveLink(WIN, '#getting-started')).toStrictEqual({
			id: 'getting-started',
			kind: 'anchor',
		});
		expect(resolveLink(WIN, '#caf%C3%A9')).toStrictEqual({
			id: 'café',
			kind: 'anchor',
		});
		expect(resolveLink(WIN, '#').kind).toBe('ignored');
	});

	test('a file beside the page is found from its folder', () => {
		expect(resolveLink(WIN, './guide.md')).toStrictEqual({
			kind: 'file',
			path: 'C:/work/docs/guide.md',
		});
		expect(resolveLink(WIN, 'img/a%20b.png')).toStrictEqual({
			kind: 'file',
			path: 'C:/work/docs/img/a b.png',
		});
		expect(resolveLink(NIX, '../src/main.rs#L10')).toStrictEqual({
			anchor: 'L10',
			kind: 'file',
			path: '/home/me/src/main.rs',
		});
		expect(resolveLink(WIN, '..\\..\\..\\..\\x.md')).toStrictEqual({
			kind: 'file',
			path: 'C:/x.md',
		});
	});

	test('a whole path is taken as it is', () => {
		expect(resolveLink(NIX, 'D:\\other\\a.md')).toStrictEqual({
			kind: 'file',
			path: 'D:/other/a.md',
		});
		expect(resolveLink(NIX, '/etc/hosts')).toStrictEqual({
			kind: 'file',
			path: '/etc/hosts',
		});
		// from the root of the drive the page is on
		expect(resolveLink(WIN, '/README.md')).toStrictEqual({
			kind: 'file',
			path: 'C:/README.md',
		});
		expect(resolveLink(WIN, 'file:///C:/work/a.md')).toStrictEqual({
			kind: 'file',
			path: 'C:/work/a.md',
		});
	});

	test('what could run something or reach another machine leads nowhere', () => {
		for (const link of [
			'',
			'  ',
			'javascript:alert(1)',
			'data:text/html,x',
			'vbscript:x',
			'ftp://example.com/a',
			'//evil/share/a.md',
			'\\\\evil\\share\\a.md',
			'file://evil/share/a.md',
		])
			expect(resolveLink(WIN, link), link).toStrictEqual({
				kind: 'ignored',
			});
	});
});

describe('tidyPath', () => {
	test('follows . and .. and never climbs over the root', () => {
		expect(tidyPath('C:\\a\\.\\b\\..\\c')).toBe('C:/a/c');
		expect(tidyPath('/a/../../b')).toBe('/b');
		expect(tidyPath('//host/share/a/../../../b')).toBe('//host/share/b');
		expect(tidyPath('C:')).toBe('C:/');
	});
});

describe('imageKind', () => {
	test('tells a picture of the web from one of this machine', () => {
		expect(imageKind('https://example.com/a.png')).toBe('remote');
		expect(imageKind('//example.com/a.png')).toBe('remote');
		expect(imageKind('img/a.png')).toBe('local');
		expect(imageKind('C:\\img\\a.png')).toBe('local');
		expect(imageKind('/img/a.png')).toBe('local');
		expect(imageKind('file:///C:/img/a.png')).toBe('local');
	});

	test('a picture written in the page is shown, unless it could run something', () => {
		expect(imageKind('data:image/png;base64,AAAA')).toBe('inline');
		expect(imageKind('data:image/svg+xml,<svg/>')).toBe('remote');
		expect(imageKind('data:text/html,x')).toBe('remote');
	});
});

describe('headingId', () => {
	test('is the heading in lower case, with dashes for its spaces', () => {
		expect(headingId('Getting Started')).toBe('getting-started');
		expect(headingId(' What’s new in 2.0? ')).toBe('whats-new-in-20');
		expect(headingId('Instalación rápida')).toBe('instalación-rápida');
	});
});
