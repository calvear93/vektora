import { describe, expect, test } from 'vitest';
import {
	isPlainPath,
	placeUnder,
	quotedPath,
	shellKind,
} from './drop.model.ts';

describe('a path let go over a terminal', () => {
	test.each([
		['pwsh.exe', 'powershell'],
		[String.raw`C:\Windows\System32\cmd.exe`, 'cmd'],
		['wsl.exe', 'wsl'],
		[String.raw`C:\Program Files\Git\bin\bash.exe`, 'posix'],
		['/bin/zsh', 'posix'],
	])('%s is read as %s', (command, kind) => {
		expect(shellKind(command)).toBe(kind);
	});

	test.each([
		['C:/a/b.ts', 'powershell', String.raw`C:\a\b.ts`],
		['C:/my docs/b.ts', 'powershell', String.raw`'C:\my docs\b.ts'`],
		["C:/it's/$(x).ts", 'powershell', String.raw`'C:\it''s\$(x).ts'`],
		// a quote of a printed page ends a text of PowerShell too
		[
			'C:/a\u2019; calc; \u2018.ts',
			'powershell',
			"'C:\\a\u2019\u2019; calc; \u2018\u2018.ts'",
		],
		['C:/a&b/c.ts', 'cmd', String.raw`"C:\a&b\c.ts"`],
		['C:/a/b.ts', 'cmd', String.raw`C:\a\b.ts`],
		['C:/my docs/b.ts', 'wsl', "'/mnt/c/my docs/b.ts'"],
		['D:/a/b.ts', 'wsl', '/mnt/d/a/b.ts'],
		['C:/a/b.ts', 'posix', String.raw`'C:\a\b.ts'`],
		[
			"/home/a/it's $HOME.ts",
			'posix',
			String.raw`'/home/a/it'\''s $HOME.ts'`,
		],
		['/home/a/b.ts', 'posix', '/home/a/b.ts'],
		['-rf', 'posix', "'-rf'"],
	] as const)('%s in %s is written %s', (path, shell, written) => {
		expect(quotedPath(path, shell)).toBe(written);
	});

	test('is refused when it is not what it looks like', () => {
		expect(isPlainPath('C:/a b/ñandú.ts')).toBe(true);
		expect(
			['a\nb', 'a\u001B[31m', 'a\u202Egpj.exe'].some(isPlainPath),
		).toBe(false);
	});
});

describe('where files are let go', () => {
	const source = {
		hasComposer: () => false,
		kindOf: (id: string) =>
			id === 'a' ? ('agent' as const) : ('terminal' as const),
	};
	const page = () => {
		document.body.innerHTML = `
			<div role="tablist"><i id="tab"></i></div>
			<section data-pane-frame="a"><div data-pane="a" id="agent"></div></section>
			<section data-pane-frame="t"><div data-pane="t" id="shell"></div></section>
			<section data-pane-frame="d"><div id="document"></div></section>
			<div role="tree" data-root="C:/x" id="empty">
				<div data-path="C:/x/src" data-kind="dir" id="folder"></div>
				<div data-path="C:/x/src/a.ts" data-kind="file" id="inside"></div>
				<div data-path="C:/x/b.ts" data-kind="file" id="outside"></div>
			</div><p id="nowhere"></p>`;

		return (id: string, own?: string) =>
			placeUnder(document.querySelector(`#${id}`), { ...source, own })
				?.place;
	};

	test('is told by what is under the pointer', () => {
		const at = page();

		expect(at('tab')).toEqual({ kind: 'open' });
		expect(at('document')).toEqual({ kind: 'open' });
		expect(at('agent')).toMatchObject({ paneId: 'a', kind: 'agent' });
		expect(at('shell')).toEqual({ paneId: 't', kind: 'terminal' });
		expect(at('nowhere')).toBeUndefined();
	});

	test('is the folder of what is under it, in the tree', () => {
		const at = page();
		const folder = (path: string, isMove = false) => ({
			isMove,
			kind: 'folder',
			path,
		});

		expect(at('folder')).toEqual(folder('C:/x/src'));
		expect(at('inside')).toEqual(folder('C:/x/src'));
		expect(at('outside')).toEqual(folder('C:/x'));
		expect(at('empty')).toEqual(folder('C:/x'));
		expect(at('folder', 'C:/x/b.ts')).toEqual(folder('C:/x/src', true));
	});

	test('is nowhere for what is there already, or would go into itself', () => {
		const at = page();

		expect(at('outside', 'C:/x/b.ts')).toBeUndefined();
		expect(at('folder', 'C:/x/src')).toBeUndefined();
		expect(at('inside', 'C:/x/src')).toBeUndefined();
	});
});
