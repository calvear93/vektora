import { createStore } from 'jotai';
import { describe, expect, test } from 'vitest';
import { type Config } from '../../ipc/ipc.model.ts';
import { configAtom } from '../../store/config.store.ts';
import { chosenThemesAtom, wornThemesAtom } from './themes.store.ts';

const config = (window: Record<string, unknown>) =>
	({ window }) as unknown as Config;

describe('the themes in use', () => {
	test('are the same ones when another setting is saved', () => {
		const store = createStore();

		store.set(configAtom, config({ contentPadding: 8, themeDark: 'x' }));

		const chosen = store.get(chosenThemesAtom);
		const worn = store.get(wornThemesAtom);

		store.set(configAtom, config({ contentPadding: 20, themeDark: 'x' }));

		// nothing that follows them (the sheet of the page) is made again
		expect(store.get(chosenThemesAtom)).toBe(chosen);
		expect(store.get(wornThemesAtom)).toBe(worn);

		store.set(configAtom, config({ contentPadding: 20, themeDark: 'y' }));

		expect(store.get(chosenThemesAtom)).toStrictEqual({
			dark: 'y',
			light: chosen.light,
		});
	});
});
