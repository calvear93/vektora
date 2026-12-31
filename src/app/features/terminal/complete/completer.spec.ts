import { afterEach, beforeAll, beforeEach, describe, expect, vi, test } from 'vitest';
import {
	type CompletionConfig,
	type CompletionOffer,
} from '../../../ipc/ipc.model.ts';
import { type ShellKind } from '../../drop/drop.model.ts';
import { readSpec } from './catalog.ts';
import { type Completion, createCompleter, upFrom } from './completer.ts';

const CONFIG: CompletionConfig = {
	acceptRight: true,
	acceptTab: true,
	enabled: true,
	ghost: false,
	list: true,
	modules: {},
	paths: false,
	remember: true,
	whileTyping: true,
};
const HELD: Record<string, CompletionOffer[]> = {
	'basic:past': [{ at: '1', note: '1', value: 'git switch old --quiet' }],
	'git:branches': [{ value: 'main' }, { value: 'old' }],
};

const key = (name: string, more: KeyboardEventInit = {}) =>
	new KeyboardEvent('keydown', { key: name, ...more });

/** A shell that writes what it is sent, with what suggests in it. */
const start = (
	change: Partial<CompletionConfig> = {},
	held: Record<string, CompletionOffer[]> = HELD,
	kind: ShellKind = 'powershell',
) => {
	const config = { ...CONFIG, ...change };
	const ask = vi.fn<
		(sources: string[]) => Promise<Record<string, CompletionOffer[]>>
	>((sources) =>
		Promise.resolve(
			Object.fromEntries(sources.map((one) => [one, held[one] ?? []])),
		),
	);
	let line = '';
	let turn = 1;
	let shown: Completion | undefined;
	let follow: () => void = () => undefined;
	const completer = createCompleter({
		ask,
		config: () => config,
		isOpenKey: (event) => event.ctrlKey && event.key === ' ',
		own: () => Promise.resolve({ broken: [], specs: new Map() }),
		send: (keys) => {
			for (const one of keys)
				line = one === '\u007F' ? line.slice(0, -1) : line + one;
			follow();
		},
		shell: kind,
		tell: (next) => {
			shown = next;
		},
	});
	const show = (more = {}) =>
		completer.follow(
			{
				isForetold: false,
				isInside: false,
				text: line,
				x: line.length + 2,
				y: 0,
				...more,
			},
			turn,
		);

	follow = show;

	const settle = () => vi.advanceTimersByTimeAsync(50);

	return {
		ask,
		completer,
		line: () => line,
		names: () => shown?.suggestions.map(({ value }) => value),
		settle,
		show,
		shown: () => shown,
		type: async (text: string) => {
			for (const one of text) {
				completer.typed(one);
				line += one;
				show();
			}
			await settle();
		},
		next: () => {
			line = '';
			turn++;
			show();
		},
	};
};

describe('createCompleter', () => {
	beforeAll(async () => {
		await readSpec('git');
		await readSpec('docker');
	});
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	test('suggests while one types, and writes the one that is taken', async () => {
		const shell = start();

		await shell.type('git swi');
		expect(shell.names()?.[0]).toBe('switch');

		expect(shell.completer.key(key('Tab'))).toBe(true);
		await shell.settle();
		expect(shell.line()).toBe('git switch ');
		// the one that was used here goes first
		expect(shell.names()?.slice(0, 2)).toStrictEqual(['old', 'main']);
	});

	test('says nothing while it is off', async () => {
		const shell = start({ enabled: false });

		await shell.type('git swi');
		expect(shell.shown()).toBeUndefined();
		expect(shell.ask).not.toHaveBeenCalled();
		expect(shell.completer.key(key('Tab'))).toBe(false);
		expect(shell.completer.key(key(' ', { ctrlKey: true }))).toBe(false);
	});

	test('leaves Enter to the shell always, and the arrows until one goes in', async () => {
		const shell = start();

		await shell.type('git switch ');
		expect(shell.completer.key(key('Enter'))).toBe(false);
		expect(shell.completer.key(key('ArrowUp'))).toBe(false);

		expect(shell.completer.key(key('ArrowDown'))).toBe(true);
		expect(shell.shown()).toMatchObject({ at: 0, isIn: true });
		shell.completer.key(key('ArrowDown'));
		expect(shell.shown()?.at).toBe(1);
		expect(shell.completer.key(key('Enter'))).toBe(false);

		shell.completer.key(key('ArrowUp'));
		shell.completer.key(key('ArrowUp'));
		expect(shell.shown()?.isIn).toBe(false);
		expect(shell.completer.key(key('ArrowUp'))).toBe(false);
	});

	test('closes until the next line, or until it is asked for', async () => {
		const shell = start();

		await shell.type('git s');
		expect(shell.completer.key(key('Escape'))).toBe(true);
		await shell.type('w');
		expect(shell.shown()).toBeUndefined();
		// with nothing on show, the keys are of the shell
		expect(shell.completer.key(key('Tab'))).toBe(false);
		expect(shell.completer.key(key('Escape'))).toBe(false);

		expect(shell.completer.key(key(' ', { ctrlKey: true }))).toBe(true);
		await shell.settle();
		expect(shell.names()?.[0]).toBe('switch');

		shell.completer.key(key('Escape'));
		shell.next();
		await shell.type('git s');
		expect(shell.shown()).toBeDefined();
	});

	test('does not open for a line of the history, nor inside a word', async () => {
		const shell = start();

		await shell.type('git switch ');
		shell.completer.typed('\u001B[A');
		shell.completer.follow(
			{ isForetold: false, isInside: false, text: 'git s', x: 7, y: 0 },
			1,
		);
		await shell.settle();
		expect(shell.shown()).toBeUndefined();

		shell.next();
		await shell.type('git s');
		shell.show({ isInside: true });
		await shell.settle();
		expect(shell.shown()).toBeUndefined();
	});

	test('does not offer in cmd a name that would end its quotes', async () => {
		const names = [{ value: 'x"&calc&"' }, { value: 'xy' }];
		const cmd = start({}, { 'git:branches': names }, 'cmd');
		const other = start({}, { 'git:branches': names });

		await cmd.type('git switch x');
		await other.type('git switch x');
		expect(cmd.names()).toStrictEqual(['xy']);
		expect(other.names()).toHaveLength(2);
	});

	test('does not take for a key what the terminal answers by itself', async () => {
		const shell = start();

		await shell.type('git sw');
		for (const answer of ['\u001B[8;11R', '\u001B[I', '\u001B[?1;2c'])
			shell.completer.typed(answer);
		shell.show({ y: 3 });
		await shell.settle();
		expect(shell.names()?.[0]).toBe('switch');
	});

	test('goes on with the line in grey, with or without the list', async () => {
		const only = start({ ghost: true, list: false });

		await only.type('git switch m');
		expect(only.shown()).toMatchObject({ ghost: 'ain', hasList: false });
		only.completer.key(key('ArrowRight'));
		expect(only.line()).toBe('git switch main ');

		const both = start({ ghost: true });

		// what was run here goes first, and the key takes what is seen
		await both.type('git switch o');
		expect(both.shown()).toMatchObject({ ghost: 'ld --quiet', hasList: true });
	});

	test('takes what the grey text shows', async () => {
		const shell = start({ ghost: true, list: false });

		await shell.type('git switch o');
		shell.completer.key(key('Tab'));
		expect(shell.line()).toBe('git switch old --quiet');
	});

	test('leaves the grey text, and its key, to a shell that has its own', async () => {
		const shell = start({ ghost: true });

		await shell.type('git switch m');
		shell.show({ isForetold: true });
		await shell.settle();
		expect(shell.shown()).toMatchObject({ ghost: '', hasList: true });
		expect(shell.completer.key(key('ArrowRight'))).toBe(false);
		expect(shell.completer.key(key('Tab'))).toBe(true);
	});

	test('opens only with its key when the person wants it so', async () => {
		const shell = start({ whileTyping: false });

		await shell.type('git swi');
		expect(shell.shown()).toBeUndefined();
		shell.completer.key(key(' ', { ctrlKey: true }));
		await shell.settle();
		expect(shell.names()?.[0]).toBe('switch');
	});

	test('takes only the keys that were chosen', async () => {
		const shell = start({ acceptTab: false });

		await shell.type('git swi');
		expect(shell.completer.key(key('Tab'))).toBe(false);
		expect(shell.completer.key(key('ArrowRight'))).toBe(true);
	});

	test('says nothing of a program whose module is off', async () => {
		const shell = start({ modules: { git: false } });

		await shell.type('git swi');
		expect(shell.names()).not.toContain('switch');

		// a service is asked nothing until its module is on
		shell.next();
		await shell.type('docker logs ');
		expect(shell.ask.mock.calls.flat(2)).not.toContain('docker:running');
	});

	test('looks things up once for a word, and again for the next line', async () => {
		const shell = start();
		const branches = () =>
			shell.ask.mock.calls.filter(([sources]) =>
				sources.includes('git:branches'),
			).length;

		await shell.type('git switch mai');
		expect(branches()).toBe(1);
		shell.next();
		await shell.type('git switch m');
		expect(branches()).toBe(2);
	});

	test('shows nothing that comes after the line was sent', async () => {
		const shell = start();

		await shell.type('git');
		void shell.type(' switch ');
		shell.completer.follow(undefined, 1);
		await shell.settle();
		expect(shell.shown()).toBeUndefined();
	});
});

test('the folder over the one that is written', () => {
	expect(
		['src/app/ma', 'src/app/', 'src/', '', './', '../', '../../', '~/', 'C:\\', 'a\\b\\'].map(
			(path) => upFrom(path),
		),
	).toStrictEqual([
		'src/app/',
		'src/',
		'',
		'../',
		'../',
		'../../',
		'../../../',
		'~/',
		'C:\\',
		'a\\',
	]);
});

describe('Tab over the folders', () => {
	/** A folder with one inside of it, as the core tells them. */
	const walk = (change: Partial<CompletionConfig> = {}) => {
		const held: Record<string, CompletionOffer[]> = {
			'basic:files': [
				{ kind: 'folder', value: 'src' },
				{ kind: 'file', value: 'setup.ts' },
			],
			'basic:folders': [{ kind: 'folder', value: 'src' }],
		};
		const shell = start(
			{ enabled: false, paths: true, ...change },
			held,
			'posix',
		);
		const press = async (name: string) => {
			const isTaken = shell.completer.key(key(name));

			await shell.settle();

			return isTaken;
		};

		return { ...shell, held, press };
	};

	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	test('opens them with the rest off, and goes into one', async () => {
		const shell = walk();

		await shell.type('cat s');
		expect(shell.shown()).toBeUndefined();
		expect(await shell.press('Tab')).toBe(true);
		expect(shell.names()).toStrictEqual(['src', 'setup.ts']);
		expect(shell.shown()?.folder).toBe('./');

		shell.held['basic:files'] = [{ kind: 'folder', value: 'src/app' }];
		await shell.press('ArrowRight');
		expect(shell.line()).toBe('cat src/');
		expect(shell.names()).toStrictEqual(['src/app']);

		await shell.press('ArrowLeft');
		expect(shell.line()).toBe('cat ');
	});

	test('goes on when the shell erases a letter at a time', async () => {
		const shell = walk();

		await shell.type('cat s');
		await shell.press('Tab');
		shell.held['basic:files'] = [{ kind: 'folder', value: 'src/app' }];
		shell.completer.key(key('ArrowRight'));
		// the cursor of Git Bash goes back over a letter before it is erased
		shell.show({ isInside: true });
		shell.show();
		await shell.settle();
		expect(shell.names()).toStrictEqual(['src/app']);
	});

	test('Enter writes the one chosen and runs nothing; the next one is of the shell', async () => {
		const shell = walk();

		await shell.type('cat s');
		await shell.press('Tab');
		await shell.press('ArrowDown');
		await shell.press('ArrowDown');
		expect(await shell.press('Enter')).toBe(true);
		expect(shell.line().trim()).toBe('cat setup.ts');
		expect(shell.shown()).toBeUndefined();
		expect(await shell.press('Enter')).toBe(false);
	});

	test('cd is only given folders', async () => {
		const shell = walk();

		await shell.type('cd s');
		await shell.press('Tab');
		expect(shell.names()).toStrictEqual(['src']);
	});

	test('with no path to offer, or while it is off, Tab is the one of the shell', async () => {
		const shell = walk();

		await shell.type('cat zz');
		await shell.press('Tab');
		expect(shell.line()).toBe('cat zz\t');

		const off = walk({ paths: false });

		await off.type('cat s');
		expect(await off.press('Tab')).toBe(false);
	});

	test('Escape closes them', async () => {
		const shell = walk();

		await shell.type('cat s');
		await shell.press('Tab');
		expect(await shell.press('Escape')).toBe(true);
		expect(shell.shown()).toBeUndefined();
		expect(shell.line()).toBe('cat s');
	});
});
