import { expect, test } from 'vitest';
import { APP_TEXTS_EN } from '../../../i18n/en.ts';
import { APP_TEXTS_ES } from '../../../i18n/es.ts';
import {
	changeLines,
	OPTION_GROUPS,
	optionName,
	withChange,
} from './claude-options.model.ts';

const VALUES = { model: 'opus', verbose: true };

test('a change that is put back is no change', () => {
	const changed = withChange({}, VALUES, 'model', 'sonnet');

	expect(changed).toStrictEqual({ model: 'sonnet' });
	expect(withChange(changed, VALUES, 'model', 'opus')).toStrictEqual({});
	// a key that is not there and is given none stays as it was
	expect(withChange({}, VALUES, 'tui', null)).toStrictEqual({});
});

test('the changes are told as the file says them', () => {
	expect(
		changeLines({ tui: 'fullscreen', model: null }, VALUES),
	).toStrictEqual([
		{ after: undefined, before: '"opus"', key: 'model' },
		{ after: '"fullscreen"', before: undefined, key: 'tui' },
	]);
});

test.each([
	['en', APP_TEXTS_EN],
	['es', APP_TEXTS_ES],
])('every option and every value of it has a name (%s)', (_, texts) => {
	const { hints, names, values } = texts.claudeOptions as unknown as Record<
		'hints' | 'names' | 'values',
		Record<string, Record<string, string> & string>
	>;
	const missing = Object.values(OPTION_GROUPS)
		.flat()
		.flatMap(({ key, takes }) => {
			const name = optionName(key);

			return [
				names[name] ? [] : [`name of ${key}`],
				hints[name] ? [] : [`hint of ${key}`],
				takes.kind === 'one'
					? takes.values
							.filter((value) => !values[name]?.[value])
							.map((value) => `${key}: ${value}`)
					: [],
			].flat();
		});

	expect(missing).toStrictEqual([]);
});
