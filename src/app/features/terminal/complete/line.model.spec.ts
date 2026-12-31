import { describe, expect, test } from 'vitest';
import { keysFor, quoted, readLine } from './line.model.ts';

describe('readLine', () => {
	test.each([
		['git switch ma', 'posix', ['git', 'switch'], 'ma', 'ma'],
		['git switch ', 'posix', ['git', 'switch'], '', ''],
		['', 'posix', [], '', ''],
		// only the last command is being written
		['cd src && git sw', 'posix', ['git'], 'sw', 'sw'],
		['ls | gr', 'powershell', [], 'gr', 'gr'],
		['dir & git st', 'cmd', ['git'], 'st', 'st'],
		['echo $(git br', 'posix', ['git'], 'br', 'br'],
		// what ends a command says nothing inside quotes
		[`git commit -m "a & b; c" -`, 'powershell', ['git', 'commit', '-m', 'a & b; c'], '-', '-'],
		[`cd 'two wo`, 'powershell', ['cd'], 'two wo', `'two wo`],
		[String.raw`cd two\ wo`, 'posix', ['cd'], 'two wo', String.raw`two\ wo`],
		['cd two` wo', 'powershell', ['cd'], 'two wo', 'two` wo'],
		// in cmd it is one more letter
		[`echo it's m`, 'cmd', ['echo', `it's`], 'm', 'm'],
		[String.raw`cd src\ap`, 'powershell', ['cd'], String.raw`src\ap`, String.raw`src\ap`],
		// what is given to a variable is not the program
		['A=1 B=2 npm r', 'posix', ['npm'], 'r', 'r'],
		['$x = git st', 'powershell', ['git'], 'st', 'st'],
	] as const)('reads %j in %s', (line, shell, words, word, raw) => {
		expect(readLine(line, shell)).toStrictEqual({ raw, word, words });
	});
});

describe('quoted', () => {
	test.each([
		['main', 'powershell', 'main'],
		['two words', 'powershell', `'two words'`],
		[`it's`, 'powershell', `'it''s'`],
		// it would be a splat, and a block
		['@scope/pkg', 'powershell', `'@scope/pkg'`],
		['stash@{0}', 'powershell', `'stash@{0}'`],
		['stash@{0}', 'cmd', 'stash@{0}'],
		['a&b', 'cmd', '"a&b"'],
		[`it's`, 'posix', String.raw`'it'\''s'`],
		['~/two words', 'posix', `~/'two words'`],
		['$(rm x)', 'posix', `'$(rm x)'`],
		['$(rm x)', 'powershell', `'$(rm x)'`],
	] as const)('writes %j in %s', (text, shell, wanted) => {
		expect(quoted(text, shell)).toBe(wanted);
	});
});

describe('what cannot be written safely', () => {
	test('is not written: in cmd a quote ends the quotes, and a % is a variable', () => {
		expect(quoted('x"&calc&"', 'cmd')).toBeUndefined();
		expect(quoted('%PATH%', 'cmd')).toBeUndefined();
		expect(quoted('a\nb', 'posix')).toBeUndefined();
		// the others have a way to
		expect(quoted('x"&calc&"', 'powershell')).toBe(`'x"&calc&"'`);
		expect(quoted('x"&calc&"', 'posix')).toBe(`'x"&calc&"'`);
	});
});

describe('keysFor', () => {
	test('goes on with what is written, or writes it again', () => {
		expect(keysFor('ma', 'main ')).toBe('in ');
		expect(keysFor('', 'main ')).toBe('main ');
		expect(keysFor('MA', 'main ')).toBe('\u007F\u007Fmain ');
		expect(keysFor('two w', `'two words'`)).toBe(
			`${'\u007F'.repeat(5)}'two words'`,
		);
	});
});
