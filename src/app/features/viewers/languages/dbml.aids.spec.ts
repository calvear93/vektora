import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { describe, expect, test } from 'vitest';
import { completeDbml } from './dbml.aids.ts';

const BASE = 'Table users {\n  id int [pk]\n  role text\n}\n';

const labelsAt = (typed: string, isReadOnly = false, isExtended = false) => {
	const at = BASE.length + typed.indexOf('|');
	const state = EditorState.create({
		doc: BASE + typed.replace('|', ''),
		extensions: EditorState.readOnly.of(isReadOnly),
	});
	const found = completeDbml(
		new CompletionContext(state, at, false),
		isExtended,
	);

	return (
		found && { ...found, options: found.options.map((one) => one.label) }
	);
};

describe('completeDbml', () => {
	test('offers the tables, then the columns of the one that was named', () => {
		expect(labelsAt('Ref: us|')?.options).toContain('users');
		expect(labelsAt('Ref: users.|')?.options).toStrictEqual(['id', 'role']);
	});

	test('offers what a column may be set to, over the word being typed', () => {
		const found = labelsAt('Table a {\n  id int [p|]\n}');

		expect(found?.options).toContain('pk');
		expect(found?.from).toBe(BASE.length + 'Table a {\n  id int ['.length);
	});

	test('in a .vdbml, its blocks and what goes in them', () => {
		const at = (typed: string) => labelsAt(typed, false, true)?.options;

		expect(at('Pro|')).toContain('Procedure');
		expect(labelsAt('Pro|')?.options ?? []).not.toContain('Procedure');
		expect(at('Procedure p {\n  o|\n}')).toContain('out');
		expect(at('Procedure p {\n  uses: [|]\n}')).toContain('users');
	});

	test('says nothing in a remark, in a text, nor where nothing is written', () => {
		expect(labelsAt('// us|')).toBeNull();
		expect(labelsAt("Table a {\n  id int [note: 'us|']\n}")).toBeNull();
		expect(labelsAt('Ref: us|', true)).toBeNull();
		expect(labelsAt('|')).toBeNull();
	});
});
