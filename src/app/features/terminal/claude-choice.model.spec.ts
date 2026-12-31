import { describe, expect, test } from 'vitest';
import { choiceOn, isModelChoice, isTold } from './claude-choice.model.ts';

const screen = (text: string) =>
	text.split('\n').map((row) => ({ firm: row, text: row }));

/** As Claude Code 2.1.358 draws it, in a terminal of a hundred columns. */
const SWITCH = `❯ hello

● Hello there.

${'▔'.repeat(100)}
  Switch model?
  Your next response will be slower and use more tokens

  This conversation is cached for the current model. Switching to Haiku 5.5 means the full history
  gets re-read.

  ❯ 1. Yes, switch to Haiku 5.5
    2. No, go back

  enter to confirm · esc to cancel`;

const CREATE = `● Write(D:/Work/notes/accesos.mac)

${'─'.repeat(100)}
 Opened changes in Vektora ⧉
 ..\\..\\notes\\accesos.mac
 Do you want to create accesos.mac?
 ❯ 1. Yes
   2. Yes, and always allow access to D:\\Work\\notes for this
      session (shift+tab)
   3. No

 tab to amend · ctrl+x r to report unwanted prompt · esc to cancel`;

const PLAN = `   - step 9 of the plan
${'─'.repeat(100)}
  Would you like to proceed?

  ❯ 1. Yes, and use auto mode
    2. Yes, manually approve edits
    3. Tell Claude what to change
       shift+tab to approve with this feedback
  ctrl+g to edit in Notepad · ~/.claude/plans/a-plan.md · esc to cancel`;

describe('what Claude Code asks by itself', () => {
	test('a plan: how to press an option is not in its words, and a hook tells it', () => {
		const choice = choiceOn(screen(PLAN))!;

		expect(choice.options.map(({ label }) => label)).toStrictEqual([
			'Yes, and use auto mode',
			'Yes, manually approve edits',
			'Tell Claude what to change',
		]);
		expect(isTold(choice)).toBe(true);
		expect(isTold(choiceOn(screen(CREATE))!)).toBe(true);
		expect(isTold(choiceOn(screen(SWITCH))!)).toBe(false);
	});

	test('a list in the place of its box is read whole', () => {
		expect(choiceOn(screen(SWITCH))).toStrictEqual({
			detail: [
				'Your next response will be slower and use more tokens',
				'This conversation is cached for the current model. Switching to Haiku 5.5 means the full history gets re-read.',
			],
			options: [
				{ key: '1', label: 'Yes, switch to Haiku 5.5' },
				{ key: '2', label: 'No, go back' },
			],
			title: 'Switch model?',
		});
		expect(isModelChoice(choiceOn(screen(SWITCH))!)).toBe(true);
	});

	test('the question over the answers is its title, and an option may take two rows', () => {
		const choice = choiceOn(screen(CREATE))!;

		expect(choice.title).toBe('Do you want to create accesos.mac?');
		expect(choice.options.map(({ label }) => label)).toStrictEqual([
			'Yes',
			String.raw`Yes, and always allow access to D:\Work\notes for this session (shift+tab)`,
			'No',
		]);
		expect(isModelChoice(choice)).toBe(false);
	});

	test('what was said, or answered, is not asked', () => {
		const box = `\n${'─'.repeat(100)}\n❯ \n${'─'.repeat(100)}\n  auto mode on`;

		expect(choiceOn(screen(SWITCH + box))).toBeUndefined();
		expect(
			choiceOn(screen('● Do this:\n  1. One\n  2. Two\n  esc to cancel')),
		).toBeUndefined();
		expect(choiceOn(screen(''))).toBeUndefined();
	});

	test('a list that a number does not answer is left to the terminal', () => {
		expect(
			choiceOn(screen(SWITCH.replace('Switch model?', 'Select model'))),
		).toBeUndefined();
		expect(
			choiceOn(
				screen(SWITCH.replace('enter to', '←/→ to adjust · enter to')),
			),
		).toBeUndefined();
		expect(
			choiceOn(screen(SWITCH.replace('1. Yes', '1. [ ] Yes'))),
		).toBeUndefined();
		// cut by the edge of the terminal, how to leave it is not seen
		expect(
			choiceOn(screen(SWITCH.replace('esc to cancel', ''))),
		).toBeUndefined();
	});
});
