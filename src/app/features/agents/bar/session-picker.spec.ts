import { describe, expect, test } from 'vitest';
import { type PickerScreen, pickHere } from './session-picker.keys.ts';
import { pickerOn, placeIn } from './session-picker.model.ts';

/** As Claude Code 2.1.358 draws them. */
const MODELS = `▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
  Select model
  Your pick is the default for new sessions. For other
  models, use --model.
  ❯ 1. Default (recommended) ✔  Use the default model
                                (currently Opus 5.6)
    2. Opus                     Opus 5.6
    3. Fable                    Fable 5.2
    4. Sonnet                   Sonnet 5.6
    5. Haiku                    Haiku 5.5
  $4/$20 per Mtok
  ◐ Medium effort (default) ←/→ to adjust
  s to use this session only · enter to save · esc to cancel`;

const EFFORTS = `▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
  Effort
          Faster                             Smarter
          ──────────────────────────────▲───────────
          low     medium     high     xhigh      max
                        Ultracode  off
                        tab to toggle
  ←/→ to adjust · s to use this session only · enter to save
  · esc to cancel`;

/** The highest effort is never kept: Enter is what chooses it. */
const MAX = `▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
  Effort
          Faster                             Smarter
          ────────────────────────────────────────▲─
          low     medium     high     xhigh      max
  May use excessive tokens resulting in long response times
  or overthinking. Use sparingly for the hardest tasks.
                        Ultracode  off
                        tab to toggle
  ←/→ to adjust · enter to use this session only · esc to
  cancel`;

/** With room for it, what else can be chosen goes beside the line. */
const WIDE = `▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔▔
  Effort

                Faster                             Smarter
                ─▲────────────────────────────────────────      Ultracode  off
                low     medium     high     xhigh      max      tab to toggle

  ←/→ to adjust · s to use this session only · enter to save · esc to cancel`;

const ESCAPE = '\u001B';

const rowsOf = (text: string) =>
	text.split('\n').map((row) => ({ firm: row, text: row }));

/** A Claude with one of its lists open, that moves its cursor as it is told. */
const claudeWith = (lists: readonly string[], at: number) => {
	const sent: string[] = [];
	let place = at;
	let isOpen = true;
	const screen: PickerScreen = {
		read: () => rowsOf(isOpen ? lists[place]! : '❯ \n  ? for shortcuts'),
		send: (keys) => {
			sent.push(keys);

			const steps = keys.split(ESCAPE).filter((key) => /^\[[A-D]$/u.test(key));

			if (steps.length === 0) isOpen = false;
			for (const step of steps) place += /[BC]$/u.test(step) ? 1 : -1;
		},
	};

	return { screen, sent };
};

/** The list of models with the cursor on each row. */
const models = [1, 2, 3, 4, 5].map((row) =>
	MODELS.replace('❯ 1.', '  1.').replace(`  ${row}.`, `❯ ${row}.`),
);

describe('the lists of Claude that change what a session runs with', () => {
	// tests
	test('they are read as they are drawn', () => {
		const list = pickerOn(rowsOf(MODELS))!;

		expect(list).toMatchObject({ kind: 'model', onlyHere: 's' });
		expect(list.options.findIndex(({ isCurrent }) => isCurrent)).toBe(0);
		expect(
			['opus', 'fable', 'sonnet', 'haiku', 'opus[1m]'].map((name) =>
				placeIn(list, name),
			),
		).toEqual([1, 2, 3, 4, -1]);

		const levels = pickerOn(rowsOf(EFFORTS))!;

		expect(levels.options.map(({ name }) => name)).toEqual([
			'low',
			'medium',
			'high',
			'xhigh',
			'max',
		]);
		expect(levels.options[placeIn(levels, 'xhigh')]!.isCurrent).toBe(true);
		expect(pickerOn(rowsOf(MAX))).toMatchObject({ onlyHere: 'enter' });

		const wide = pickerOn(rowsOf(WIDE))!;

		expect(wide.options.map(({ name }) => name)).toEqual(
			levels.options.map(({ name }) => name),
		);
		expect(wide.options[0]!.isCurrent).toBe(true);
	});

	test('what is said in a conversation is not one', () => {
		expect(
			pickerOn(rowsOf('❯ /model\n  ⎿  Set model to Opus 5.6\n❯ ')),
		).toBeUndefined();
	});

	test('a model is chosen for this session alone', async () => {
		const { screen, sent } = claudeWith(models, 0);

		await expect(pickHere(screen, 'model', 'sonnet')).resolves.toBe(
			'chosen',
		);
		expect(sent).toEqual(['\u001B[B'.repeat(3), 's']);
	});

	test('the highest effort is chosen with the key it says', async () => {
		const { screen, sent } = claudeWith([EFFORTS, MAX], 0);

		await expect(pickHere(screen, 'effort', 'max')).resolves.toBe('chosen');
		expect(sent).toEqual(['\u001B[C', '\r']);
	});

	test('one that is not there, or a Claude with no such key, is left', async () => {
		const other = claudeWith(models, 0);

		await expect(pickHere(other.screen, 'model', 'other')).resolves.toBe(
			'no',
		);
		expect(other.sent).toEqual(['\u001B']);

		const old = claudeWith(
			models.map((list) =>
				list.replace('s to use this session only · ', ''),
			),
			3,
		);

		await expect(pickHere(old.screen, 'model', 'sonnet')).resolves.toBe(
			'no',
		);
		expect(old.sent).toEqual(['\u001B']);
	});
});
