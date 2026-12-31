import { describe, expect, test, vi } from 'vitest';
import { APP_TEXTS_EN } from '../../../i18n/en.ts';
import { OLED, OWN } from '../../themes/themes.store.ts';
import { themeItems } from './themes.source.ts';

const items = (does = { change: vi.fn(), tryOn: vi.fn() }) =>
	themeItems(
		{
			current: { id: OLED, type: 'dark' },
			texts: APP_TEXTS_EN,
			themes: [],
		},
		does,
	);

describe(themeItems, () => {
	test('the ones of the look in use come first, and the current one is marked', () => {
		expect(
			items().map(({ id, isCurrent }) => [id, isCurrent]),
		).toStrictEqual([
			[`theme:dark:${OWN}`, false],
			[`theme:dark:${OLED}`, true],
			[`theme:light:${OWN}`, false],
		]);
	});

	test('one is tried on while it is looked at, and taken off after', () => {
		const does = { change: vi.fn(), tryOn: vi.fn() };
		const [own] = items(does);

		own.tryOn?.()();

		expect(does.tryOn.mock.calls).toStrictEqual([
			[{ id: OWN, type: 'dark' }],
			[null],
		]);
		expect(does.change).not.toHaveBeenCalled();
	});
});
