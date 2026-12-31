import { describe, expect, test } from 'vitest';
import {
	leaveSessions,
	moveSessions,
	resumeSession,
	searchSessions,
	toggleSessions,
} from './claude-sessions.keys.ts';
import { sessionsOn } from './claude-sessions.model.ts';

const screen = (text: string) =>
	text.split('\n').map((row) => ({ firm: row, text: row }));

const RULE = '▔'.repeat(100);

/** As Claude Code 2.1.358 draws it, in a terminal of a hundred columns. */
const LIST = `▎ https://code.claude.com/docs/en/permission-modes
${RULE}
  Resume session (10 of 11)

  ⌕ type to search
    project
    ↑ 3 more
    mueve a 60fps
    21 hours ago · master · 153.3KB

    agrega un boton para aplicar los cambios de la configuracion, que se active solo cuando…
    2 days ago · master · 153.8KB

  ❯ cambia el icono
    2 days ago · master · 153.3KB
    ↓ 1 more
  
  space to preview · enter to resume · ctrl+a to show all projects · ctrl+b to only show current 
  branch · ctrl+r to rename · esc to close`;

const SEARCHED = `${RULE}
  Resume session

  ⌕ fetch 
    
  ❯ revisa por que el fetch es lento
    2 days ago · master · 153.4KB
  
  ↓ to navigate · esc to clear`;

const NONE = `${RULE}
  Resume session

  ⌕ type to search
    project
  
  No sessions in this project yet
  
  ctrl+a to show all projects · ctrl+b to only show current branch · esc to close`;

describe('the conversations Claude Code offers', () => {
	test('the ones on show, the one under the cursor, and how many more', () => {
		const list = sessionsOn(screen(LIST))!;

		expect(list).toMatchObject({
			above: 3,
			below: 1,
			empty: undefined,
			isEverywhere: false,
			isListed: true,
			isOfBranch: false,
			query: '',
			total: 11,
		});
		expect(list.rows).toStrictEqual([
			{
				details: ['21 hours ago', 'master', '153.3KB'],
				isCurrent: false,
				name: 'mueve a 60fps',
			},
			{
				details: ['2 days ago', 'master', '153.8KB'],
				isCurrent: false,
				name: 'agrega un boton para aplicar los cambios de la configuracion, que se active solo cuando…',
			},
			{
				details: ['2 days ago', 'master', '153.3KB'],
				isCurrent: true,
				name: 'cambia el icono',
			},
		]);
	});

	test('while they are searched the keys are not in the list', () => {
		expect(sessionsOn(screen(SEARCHED))).toMatchObject({
			isEverywhere: undefined,
			isListed: false,
			query: 'fetch',
			rows: [{ name: 'revisa por que el fetch es lento' }],
			total: undefined,
		});
	});

	test('with none, what Claude says of it', () => {
		expect(sessionsOn(screen(NONE))).toMatchObject({
			empty: 'No sessions in this project yet',
			rows: [],
		});
	});

	test('what is of all the projects, or only of a branch', () => {
		const all = LIST.replace('show all projects', 'only show current repo');
		const branch = LIST.replace(
			'only show current \n  branch',
			'show all branches',
		);

		expect(sessionsOn(screen(all))?.isEverywhere).toBe(true);
		expect(sessionsOn(screen(branch))?.isOfBranch).toBe(true);
	});

	test('one of before, or that is not whole, is not there', () => {
		expect(sessionsOn(screen(`${LIST}\n\n❯ hello`))).toBeUndefined();
		expect(
			sessionsOn(screen(LIST.split('\n').slice(0, 9).join('\n'))),
		).toBeUndefined();
		expect(sessionsOn(screen('● Resume session\n\n❯ '))).toBeUndefined();
	});
});

/** The list as Claude keeps it, driven by the keys it is sent. */
const claude = (names: string[], height = 3) => {
	let cursor = 0;
	let top = 0;
	let query = '';
	let isListed = true;
	let isOpen = true;
	let resumed: string | undefined;
	const found = () => names.filter((name) => name.includes(query));

	return {
		get resumed() {
			return resumed;
		},
		get isOpen() {
			return isOpen;
		},
		read: () => {
			if (!isOpen || resumed) return undefined;

			const rows = found();

			return {
				above: top,
				below: Math.max(rows.length - top - height, 0),
				isListed,
				query,
				rows: rows.slice(top, top + height).map((name, at) => ({
					details: ['1 day ago', 'main', '1KB'],
					isCurrent: top + at === cursor,
					name,
				})),
			};
		},
		send: (keys: string) => {
			// eslint-disable-next-line no-control-regex, regexp/no-control-character -- the keys as a terminal is given them
			for (const key of keys.match(/\u001b\[[AB]|[\s\S]/gu) ?? []) {
				if (key === '\u001B[B') {
					if (isListed)
						cursor = Math.min(cursor + 1, found().length - 1);
					isListed = true;
				} else if (key === '\u001B[A') cursor = Math.max(cursor - 1, 0);
				else if (key === '\r') {
					if (isListed) resumed = found()[cursor];
				} else if (key === '\u001B') {
					if (query) {
						query = '';
						isListed = false;
					} else isOpen = false;
				} else if (key === '\u007F') {
					if (!isListed) query = query.slice(0, -1);
				} else if (key === ' ' && isListed) isOpen = false;
				else if (key > ' ') {
					isListed = false;
					query += key;
				} else if (key === ' ') query += key;

				if (query !== '' && !isListed) cursor = 0;
				top = Math.min(top, cursor);
				if (cursor >= top + height) top = cursor - height + 1;
			}
		},
	};
};

const NAMES = ['one', 'two', 'three', 'four', 'a five', 'a six'];

describe('going through them with keys', () => {
	test('the one that was chosen is gone on with, over the cursor or under it', async () => {
		for (const wanted of [2, 0]) {
			const list = claude(NAMES);

			list.send('\u001B[B');
			await resumeSession(list, list.read()!.rows[wanted]!);
			expect(list.resumed).toBe(NAMES[wanted]);
		}
	});

	test('one that was searched too', async () => {
		const list = claude(NAMES);

		await searchSessions(list, 'a s');
		expect(list.read()?.query).toBe('a s');
		await resumeSession(list, list.read()!.rows[0]!);
		expect(list.resumed).toBe('a six');
	});

	test('one that is no longer there is not, and nothing else is', async () => {
		const list = claude(NAMES);

		expect(
			await resumeSession(list, {
				details: ['1 day ago', 'main', '1KB'],
				isCurrent: false,
				name: 'gone',
			}),
		).toBe(false);
		expect(list.resumed).toBeUndefined();
	});

	test('what is searched is corrected, also from the list', async () => {
		const list = claude(NAMES);

		await searchSessions(list, 'two');
		await searchSessions(list, 't');
		expect(list.read()?.query).toBe('t');
		list.send('\u001B[B');
		await searchSessions(list, '');
		expect(list.read()?.query).toBe('');
	});

	test('a space alone opens no preview', async () => {
		const list = claude(NAMES);

		await searchSessions(list, ' ');
		expect(list.isOpen).toBe(true);
	});

	test('the ones that do not fit are brought, and brought back', async () => {
		const list = claude(NAMES);

		await moveSessions(list, 'down');
		expect(list.read()?.rows.map(({ name }) => name)).toContain('four');
		await moveSessions(list, 'up');
		expect(list.read()?.above).toBe(0);
	});

	test('a filter is a key in the list', async () => {
		const keys: string[] = [];
		const list = sessionsOn(screen(LIST))!;
		let isAll = false;

		await toggleSessions(
			{
				read: () => ({ ...list, isEverywhere: isAll }),
				send: (key) => {
					keys.push(key);
					isAll = true;
				},
			},
			'everywhere',
		);
		expect(keys).toStrictEqual(['\u0001']);
	});

	test('it is left, whatever was searched', async () => {
		const list = claude(NAMES);

		await searchSessions(list, 'two');
		await leaveSessions(list);
		expect(list.isOpen).toBe(false);
	});
});
