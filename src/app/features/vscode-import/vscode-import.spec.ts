import { getThemeSnapshot, setTheme } from '#libs/ui-core';
import { createStore } from 'jotai';
import { afterEach, describe, expect, test } from 'vitest';
import { createBrowserConfig } from '../../ipc/ipc.browser.ts';
import { type Config, type EditorProfile } from '../../ipc/ipc.model.ts';
import { configAtom } from '../../store/config.store.ts';
import { BUILTIN_THEMES } from '../themes/builtin.ts';
import { importRows, withValues } from './vscode-import.model.ts';
import { takeSettingsAtom } from './vscode-import.store.ts';

const factory = createBrowserConfig();
const settings = (config: Config = factory, id = '') => ({
	config,
	factory,
	theme: { id, name: id || 'Vektora' },
	themes: BUILTIN_THEMES,
});
const rowsOf = (values: EditorProfile['values'], config?: Config) =>
	importRows({ values }, settings(config));
const nextOf = (values: EditorProfile['values']) =>
	Object.fromEntries(rowsOf(values).map(({ id, next }) => [id, next]));

afterEach(() => setTheme('auto'));

describe('what VS Code has', () => {
	test('is said in the words of the app', () => {
		expect(
			nextOf({
				'editor.cursorBlinking': 'expand',
				'editor.fontFamily': "'Cascadia Code', 'Fira Code', monospace",
				'editor.fontSize': 16,
				'editor.fontWeight': 'bold',
				'editor.lineHeight': 2.5,
				'editor.wordWrap': 'on',
				'editor.wrappingIndent': 'indent',
				'explorer.fileNesting.enabled': true,
				'terminal.integrated.cursorStyle': 'underline',
				'terminal.integrated.scrollback': 10_000,
				'window.zoomLevel': 1,
			}),
		).toEqual({
			'editor.cursorBlink': 'smooth',
			'editor.fontFamily': '"Cascadia Code", "Fira Code", monospace',
			'editor.fontSize': 16,
			'editor.fontWeight': 700,
			'editor.lineHeight': 2.5,
			'editor.nesting': 'on',
			'editor.wrap': true,
			'editor.wrapIndent': 'same',
			'terminal.cursorStyle': 'underline',
			'terminal.scrollback': 10_000,
			'window.zoom': 1.2,
		});
	});

	test('a height of 8 or more is in pixels, and 0 says nothing', () => {
		expect(
			nextOf({ 'editor.fontSize': 16, 'editor.lineHeight': 32 }),
		).toMatchObject({ 'editor.lineHeight': 2 });
		expect(nextOf({ 'editor.lineHeight': 0 })).toEqual({});
	});

	test('what is the same, is of another kind or is not known is not listed', () => {
		expect(
			nextOf({
				'editor.fontSize': 'large',
				'editor.lineNumbers': 'on',
				'editor.padding.top': 12,
				'editor.wordWrap': 'constructor',
				'some.secret': 'value',
			}),
		).toEqual({});
	});

	test('the features of a font say whether it has ligatures', () => {
		expect(nextOf({ 'editor.fontLigatures': "'calt' off" })).toEqual({
			'editor.fontLigatures': false,
		});
		expect(nextOf({ 'editor.fontLigatures': "'calt', 'ss01'" })).toEqual(
			{},
		);
	});

	test('what was changed here, and the zoom, are not marked', () => {
		const rows = rowsOf(
			{
				'editor.fontSize': 16,
				'terminal.integrated.fontSize': 14,
				'window.zoomLevel': 1,
			},
			withValues(factory, [{ id: 'terminal.fontSize', value: 16 }]),
		);

		expect(
			Object.fromEntries(
				rows.map(({ id, isSuggested }) => [id, isSuggested]),
			),
		).toEqual({
			'editor.fontSize': true,
			'terminal.fontSize': false,
			'window.zoom': false,
		});
	});

	test('its theme is found by its name, when the app has it', () => {
		const id = (name: string) =>
			rowsOf({ 'workbench.colorTheme': name })[0]?.theme?.id;

		expect(id('One Hunter Theme Vercel')).toBe('one-hunter-vercel');
		expect(id('Vercel 2024 Dark')).toBe('vercel-2024-dark');
		expect(id('Dark 2026')).toBe('dark-2026');
		expect(id('Some Other Theme')).toBeUndefined();
	});
});

test('what is taken is undone, and only that', async () => {
	const store = createStore();

	store.set(configAtom, factory);

	const undo = await store.set(
		takeSettingsAtom,
		rowsOf({
			'editor.fontSize': 16,
			'workbench.colorTheme': 'Vercel 2024 Dark',
		}),
	);

	expect(store.get(configAtom)).toMatchObject({
		editor: { fontSize: 16 },
		window: { themeDark: 'vercel-2024-dark' },
	});
	expect(getThemeSnapshot().resolvedTheme).toBe('dark');

	// changed after, by the person: it stays
	store.set(
		configAtom,
		withValues(store.get(configAtom)!, [
			{ id: 'editor.wrap', value: true },
		]),
	);
	await undo();

	expect(store.get(configAtom)).toMatchObject({
		editor: { fontSize: 13.5, wrap: true },
		window: { themeDark: '' },
	});
	expect(getThemeSnapshot().theme).toBe('auto');
});
