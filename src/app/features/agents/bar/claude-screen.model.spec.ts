import { describe, expect, test } from 'vitest';
import {
	activityOn,
	asksLeave,
	hasDraft,
	isAsking,
	effortOn,
	isResting,
	modelOn,
	modeOn,
	isSameWork,
	nameInTitle,
	runsClaude,
	runsWith,
} from './claude-screen.model.ts';

const row = (text: string, firm = text) => ({ firm, text });
const RULE = row('─'.repeat(20));

/** The end of its screen: the prompt between two lines, and what is under it. */
const screen = (prompt = row('❯ Try "fix it"', '❯ '), under = '') => [
	row(' ▐▛███▛█   Claude Code'),
	RULE,
	prompt,
	RULE,
	row(under),
];

describe('claude-screen.model', () => {
	// tests
	test('it rests when its title does and its prompt is there', () => {
		expect(isResting('✳ Claude Code', screen())).toBe(true);
		expect(isResting('⠐ Fixing it', screen())).toBe(false);
		// a question takes the place of the prompt; its choices are not at the edge
		expect(
			isResting('✳ Claude Code', [
				row('Do you want to proceed?'),
				row(' ❯ 1. Yes'),
			]),
		).toBe(false);
		// what the person said before is still on show, and looks like the prompt
		expect(
			isResting('✳ Claude Code', [
				row('❯ make a file'),
				row('Do you want to proceed?'),
				row(' ❯ 1. Yes'),
			]),
		).toBe(false);
	});

	test('a hint in the prompt is not something written', () => {
		expect(hasDraft(screen())).toBe(false);
		expect(hasDraft(screen(row('❯ rename the')))).toBe(true);
		expect(hasDraft([])).toBe(false);
	});

	test('the mode is the one said under the prompt', () => {
		expect(
			modeOn(screen(undefined, '  ⏸ plan mode on (shift+tab to cycle)')),
		).toBe('plan');
		expect(modeOn(screen(undefined, '  ⏵⏵ accept edits on'))).toBe(
			'acceptEdits',
		);
		expect(modeOn(screen())).toBeUndefined();
		// what was said above, in the conversation, is not the mode
		expect(modeOn([row('plan mode on'), ...screen()])).toBeUndefined();
	});

	test('the model it went to by itself is the one said under the prompt', () => {
		const said =
			'  ⚠ switched to Opus 4.8 after a flagged message · /model';

		expect(modelOn(screen(undefined, said))).toStrictEqual({
			said: 'switched to Opus 4.8 after a flagged message',
			value: 'opus',
		});
		expect(modelOn(screen())).toBeUndefined();
		// one it does not know says nothing
		expect(
			modelOn(screen(undefined, '  ⚠ switched to Lyra 2 after a while')),
		).toBeUndefined();
		// what was said above, in the conversation, is not where it is now
		expect(modelOn([row(said), ...screen()])).toBeUndefined();
		expect(modelOn([row(said)])).toBeUndefined();
	});

	/** What it says in the conversation, over its box. */
	const talk = (...said: string[]) => {
		const [header, ...box] = screen();

		return [header!, ...said.map((text) => row(text)), ...box];
	};
	const HEAD = ' ▐▛███▛█   Claude Code v2.1.358';

	test('the model it was told to go to is the last one it says', () => {
		const set = (name: string) =>
			`  ⎿  Set model to ${name} and saved as your default for new sessions`;

		expect(
			modelOn(talk(HEAD, set('Haiku 5.5'), 'x', set('Opus 5.6'))),
		).toMatchObject({ value: 'opus' });
		// what a session before this one said in the same terminal is not of this one
		expect(modelOn(talk(set('Haiku 5.5'), HEAD))).toBeUndefined();
		// an answer that speaks of it is not its answer to the command
		expect(modelOn(talk('● Set model to Opus 5.6'))).toBeUndefined();
	});

	test('its effort is said over its box, or as it is changed', () => {
		expect(effortOn(talk(`${' '.repeat(60)}◐ medium · /effort`))).toEqual({
			value: 'medium',
		});
		expect(
			effortOn(
				talk(
					'  ⎿  Set effort level to low (saved as your default for new sessions): Quick',
				),
			),
		).toEqual({
			said: '⎿  Set effort level to low (saved as your default for new sessions)',
			value: 'low',
		});
		expect(effortOn(screen())).toBeUndefined();
		expect(effortOn([])).toBeUndefined();
	});

	test('what it runs with is said as it starts', () => {
		expect(
			runsWith([row('▝▜██▀  Opus 5.6 with high effort · Claude Max')]),
		).toEqual({ effort: 'high', model: 'opus' });
		expect(runsWith(screen())).toBeUndefined();
	});

	test('a terminal runs Claude from its name until another title', () => {
		expect(runsClaude('claude', false)).toBe(true);
		expect(runsClaude('✳ Fix the tests', false)).toBe(true);
		expect(runsClaude('⠐ Fix the tests', true)).toBe(true);
		expect(runsClaude('◐ Claude Code', true)).toBe(true);
		expect(runsClaude('❯ claude', true)).toBe(false);
		// other programs spin too
		expect(runsClaude('⠐ installing', false)).toBe(false);
		expect(runsClaude('C:\\repo\\claude-notes', true)).toBe(false);
	});

	test('what it is at is told by its title and what it asks', () => {
		const asks = [row('Do you want to proceed?'), row(' ❯ 1. Yes')];

		expect(activityOn('⠐ Fixing it', screen())).toBe('working');
		expect(activityOn('◑ Fixing it', screen())).toBe('working');
		expect(activityOn('✳ Fixing it', screen())).toBe('idle');
		expect(activityOn('✳ Fixing it', asks)).toBe('waiting');
		// its title may go on spinning while it asks
		expect(activityOn('⠐ Fixing it', asks)).toBe('waiting');
		expect(activityOn('claude', [])).toBeUndefined();
	});

	test('a permission is told from a question', () => {
		const choice = row(' ❯ 1. Yes');

		expect(asksLeave([row(' Do you want to proceed?'), choice])).toBe(true);
		expect(asksLeave([row(' Which one is it?'), choice])).toBe(false);
		// said in the conversation, and not asked
		expect(asksLeave([row('Do you want to proceed?')])).toBe(false);
	});

	test('a list to choose from is told from the prompt', () => {
		const row = (text: string) => ({ firm: text, text });

		expect(
			isAsking([row('❯ make a file'), row(' ❯ 1. Yes'), row('   2. No')]),
		).toBe(true);
		expect(isAsking([row('❯ 1. first of my list'), row('● Done')])).toBe(
			false,
		);
	});

	test('its name is read without the mark', () => {
		expect(nameInTitle('✳ Fix the tests')).toBe('Fix the tests');
		expect(nameInTitle('⠐ Fix the tests')).toBe('Fix the tests');
		expect(nameInTitle('api · notes')).toBe('api · notes');
		expect(nameInTitle('✳')).toBe('✳');
	});

	test('the turn of its spinner tells nothing; its rest and another task do', () => {
		expect(isSameWork('⠂ Fix the tests', '⠐ Fix the tests')).toBe(true);
		expect(isSameWork('⠂ Fix the tests', '✳ Fix the tests')).toBe(false);
		expect(isSameWork('✳ Fix the tests', '⠂ Fix the tests')).toBe(false);
		expect(isSameWork('⠂ Fix the tests', '⠂ Write the docs')).toBe(false);
	});
});
