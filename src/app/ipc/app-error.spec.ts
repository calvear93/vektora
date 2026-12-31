import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { APP_TEXTS_EN } from '../i18n/en.ts';
import { APP_TEXTS_ES } from '../i18n/es.ts';
import {
	AppError,
	appErrorOf,
	errorDetail,
	errorText,
	OTHER_ERROR,
} from './app-error.ts';

/** The codes the core may answer with, as its own list has them. */
const codesOfCore = () => {
	const source = readFileSync('src-tauri/src/error.rs', 'utf8');
	const list = /pub const CODES: &\[&str\] = &\[(?<list>[^\]]*)\];/.exec(
		source,
	);

	return [...(list?.groups?.list ?? '').matchAll(/"(?<code>[^"]+)"/g)].map(
		(found) => found.groups?.code ?? '',
	);
};

describe('errors of the core', () => {
	test('what the core sends keeps its code, its detail and what its text needs', () => {
		const error = appErrorOf({
			args: { path: 'a.txt' },
			code: 'files.changed_outside',
			detail: 'a.txt changed',
		});

		expect(error).toBeInstanceOf(AppError);
		expect(error.code).toBe('files.changed_outside');
		expect(error.args).toEqual({ path: 'a.txt' });
		expect(String(error)).toBe('a.txt changed');
		expect(error.message).toBe('a.txt changed');
	});

	test('anything else keeps its words, under the code of what has none', () => {
		expect(appErrorOf('no such file')).toMatchObject({
			code: OTHER_ERROR,
			detail: 'no such file',
		});
		expect(appErrorOf(new Error('boom')).detail).toBe('boom');
	});

	test('a code is told in the language of the person, with the detail under it', () => {
		const error = {
			code: 'config.broken',
			detail: 'expected `,` at line 3',
		};

		expect(errorText(error, APP_TEXTS_ES)).toBe(
			APP_TEXTS_ES.errors['config.broken'],
		);
		expect(errorDetail(error, APP_TEXTS_ES)).toBe('expected `,` at line 3');
		expect(
			errorText(
				{
					args: { path: 'a.txt' },
					code: 'files.changed_outside',
					detail: 'x',
				},
				APP_TEXTS_ES,
			),
		).toContain('a.txt');
	});

	test('a text is written with the name the core gave, or without one', () => {
		const named = {
			args: { name: 'C:\\a\\b.txt' },
			code: 'files.exists',
			detail: 'C:\\a\\b.txt already exists',
		};

		expect(errorText(named, APP_TEXTS_ES)).toBe('C:\\a\\b.txt ya existe.');
		expect(errorDetail(named, APP_TEXTS_ES)).toBe(named.detail);
		expect(
			errorText({ code: 'files.network', detail: 'x' }, APP_TEXTS_EN),
		).toMatch(/^That folder is on another machine/);
	});

	test('what has no text shows what the core said, once', () => {
		expect(errorText('no such file', APP_TEXTS_ES)).toBe('no such file');
		expect(errorDetail('no such file', APP_TEXTS_ES)).toBeUndefined();
	});

	test('every code of the core has a text in each language', () => {
		const codes = codesOfCore().filter((code) => code !== OTHER_ERROR);

		expect(codes.length).toBeGreaterThan(0);
		expect(Object.keys(APP_TEXTS_EN.errors).sort()).toEqual(codes.sort());
		expect(Object.keys(APP_TEXTS_ES.errors).sort()).toEqual(codes.sort());
	});
});
