import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import { type EditorState } from '@codemirror/state';
import { flagsFor, type RegexWork } from './regex.model.ts';

/** The longest text that is taken for an expression. */
const LONGEST = 2000;

const LITERAL =
	/^\/(?<pattern>(?:[^/\\]|\\.|\/(?=.*\/[a-z]*$))+)\/(?<flags>[a-z]*)$/su;

/**
 * The expression in what is chosen in a code, or in what the cursor is in: one between
 * slashes, or a text.
 *
 * @param state - the code
 * @param language - its language: the ones of ObjectScript are read by ICU
 *
 * @returns the expression; nothing when there is none
 */
export const regexAt = (
	state: EditorState,
	language: string | undefined,
):
	| (Partial<Pick<RegexWork, 'engine' | 'flags'>> &
			Pick<RegexWork, 'pattern'>)
	| undefined => {
	const { from, to } = state.selection.main;
	const isIris = language === 'objectscript';
	const engine = isIris ? 'icu' : 'javascript';
	let text = state.sliceDoc(from, Math.min(to, from + LONGEST + 1));

	if (from === to) {
		// what is asked for is read now, if it was not yet
		const tree = ensureSyntaxTree(state, to, 500) ?? syntaxTree(state);
		// a cursor at the end of one is in it too
		const node = [-1 as const, 1 as const]
			.map((side) => tree.resolveInner(from, side))
			.find(({ name }) => /regexp|string/iu.test(name));

		if (!node || node.to - node.from > LONGEST) return undefined;

		text = state.sliceDoc(node.from, node.to);
	}

	if (text.trim() === '' || text.length > LONGEST) return undefined;

	const literal = isIris ? null : LITERAL.exec(text);

	if (literal)
		return {
			engine,
			flags: flagsFor(literal.groups!.flags, engine),
			pattern: literal.groups!.pattern.replaceAll(String.raw`\/`, '/'),
		};

	const quoted = /^(?<quote>["'`])(?<inside>.*)\k<quote>$/su.exec(text);

	if (!quoted) return { engine, pattern: text };

	const { inside } = quoted.groups!;

	return {
		engine,
		pattern: isIris
			? inside.replaceAll('""', '"')
			: // a backslash is written twice in a text
				inside.replaceAll(/\\(?<char>["'\\`])/gu, '$<char>'),
	};
};
