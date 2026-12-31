import { describe, expect, test } from 'vitest';
import { chooseOffer } from './claude-offers.keys.ts';
import { type ClaudeOffers, offersOn } from './claude-offers.model.ts';

const COLUMNS = 62;
const EDGE = '─'.repeat(COLUMNS);

/** The screen of Claude Code 2.1.358, with the cursor after what is written. */
const screenOf = (over: readonly string[], written: string) => {
	const rows = [
		'▎  it assesses as lower-risk, and blocks the rest.',
		'',
		...over,
		EDGE,
		`❯ ${written}`,
		EDGE,
		'  ⏵⏵ auto mode on (shift+tab to cycle)',
	];

	return {
		columns: COLUMNS,
		cursor: { x: 2 + written.length, y: over.length + 3 },
		rows: rows.map((row) =>
			[...row.padEnd(COLUMNS)].map((text) => ({ isDim: false, text })),
		),
	};
};

const FILES = [
	'  + src/app/features/terminal\\',
	'❯ + src/app/features/terminal/terminal.session.ts',
	'  + src/app/…/some-file-with-a-long-name.component.spec.ts',
];

const COMMANDS = [
	'  /add-dir                Add a working directory',
	'❯ /auto-mode-setup        Teach auto mode about your',
	'                          environment',
	'  /autocompact            Set how full the context gets',
	'                          before auto-summarizing',
];

describe('what Claude offers over its box', () => {
	// tests
	test('files and folders, with the one that is chosen', () => {
		const read = offersOn(screenOf(FILES, 'look at @term'));

		expect(read).toMatchObject({ column: 10, from: 2, to: 5 });
		expect(
			read?.offers.map(({ isCurrent, kind, name }) => [
				kind,
				isCurrent,
				name,
			]),
		).toStrictEqual([
			['folder', false, 'src/app/features/terminal\\'],
			['file', true, 'src/app/features/terminal/terminal.session.ts'],
			[
				'file',
				false,
				'src/app/…/some-file-with-a-long-name.component.spec.ts',
			],
		]);
	});

	test('a list moved in, as a wide terminal has it, is read the same', () => {
		const moved = offersOn(
			screenOf(
				FILES.map((row) => `  ${row}`),
				'@term',
			),
		);

		expect(moved?.offers).toStrictEqual(
			offersOn(screenOf(FILES, '@term'))?.offers,
		);
	});

	test('commands, with what each does in one line', () => {
		const read = offersOn(screenOf(COMMANDS, '/a'));

		expect(
			read?.offers.map(({ hint, isCurrent, name }) => [
				name,
				hint,
				isCurrent,
			]),
		).toStrictEqual([
			['/add-dir', 'Add a working directory', false],
			['/auto-mode-setup', 'Teach auto mode about your environment', true],
			[
				'/autocompact',
				'Set how full the context gets before auto-summarizing',
				false,
			],
		]);
	});

	test('nothing while nothing is named, or nothing is found', () => {
		const effort = ['                          ◐ medium · /effort'];

		expect(offersOn(screenOf(effort, '@zzz'))).toBeUndefined();
		expect(offersOn(screenOf(effort, 'a@b.cl'))).toBeUndefined();
		expect(offersOn(screenOf(FILES, 'done'))).toBeUndefined();
		// a list of an answer is not of what is being named
		expect(offersOn(screenOf(COMMANDS, '@add'))).toBeUndefined();
	});
});

/** One that writes first, a key each, what its files have in common. */
const claudeWith = (
	names: readonly string[],
	current = -1,
	common: readonly string[] = [],
) => {
	const sent: string[] = [];
	let at = current;
	let shown = names;
	let named = '';
	const starts = [...common];
	const read = (): ClaudeOffers | undefined =>
		shown.length === 0
			? undefined
			: {
					column: 2,
					from: 0,
					named,
					offers: shown.map((name, place) => ({
						hint: '',
						isCurrent: place === at,
						kind: 'file' as const,
						name,
					})),
					to: shown.length,
				};

	return {
		read,
		sent,
		show: (next: readonly string[]) => {
			shown = next;
		},
		send: (keys: string) => {
			sent.push(keys);
			if (keys === '\t') {
				const start = starts.shift();

				if (start === undefined) shown = [];
				else named = start;

				return;
			}
			at += keys.split('\u001B[B').length - 1;
			at -= keys.split('\u001B[A').length - 1;
		},
	};
};

const offer = (name: string) => ({
	hint: '',
	isCurrent: false,
	kind: 'file' as const,
	name,
});

describe('a press on one has Claude write it', () => {
	// tests
	test('it is gone to and written, and nothing is sent', async () => {
		const claude = claudeWith(['a', 'b', 'c']);

		await expect(chooseOffer(claude, offer('b'))).resolves.toBe(true);
		expect(claude.sent).toStrictEqual(['\u001B[B\u001B[B', '\t']);
	});

	test('one over the chosen one is gone up to', async () => {
		const claude = claudeWith(['a', 'b', 'c'], 2);

		await expect(chooseOffer(claude, offer('a'))).resolves.toBe(true);
		expect(claude.sent).toStrictEqual(['\u001B[A\u001B[A', '\t']);
	});

	test('what the files have in common is written first, and then the file', async () => {
		const claude = claudeWith(['src\\a\\', 'src/a/b.ts'], -1, ['src/a']);

		await expect(chooseOffer(claude, offer('src/a/b.ts'))).resolves.toBe(
			true,
		);
		expect(claude.sent).toStrictEqual(['\u001B[B\u001B[B', '\t', '\t']);
	});

	test('a folder that is written is not written again, with its files on show', async () => {
		const claude = claudeWith(['src/a/', 'src/a/b.ts'], 0, ['src/a/']);

		await expect(chooseOffer(claude, offer('src/a/'))).resolves.toBe(true);
		expect(claude.sent).toStrictEqual(['\t']);
	});

	test('one that is no longer offered writes nothing', async () => {
		const claude = claudeWith(['a', 'b']);

		claude.show(['x']);

		await expect(chooseOffer(claude, offer('b'))).resolves.toBe(false);
		expect(claude.sent).toStrictEqual([]);
	});
});
