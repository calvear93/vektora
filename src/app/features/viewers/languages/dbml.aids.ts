import {
	type CompletionContext,
	type CompletionResult,
} from '@codemirror/autocomplete';
import { type Extension } from '@codemirror/state';
import { heeding, suggestList } from '../../suggest/suggest.extension.ts';
import { problemsOf, wordsAt } from '../dbml/dbml.parse.ts';
import { problemMarks } from './problems.look.ts';

/** A letter of a name. */
const LETTER = /[\p{L}\p{N}_]/u;

/** What opens a place where something is chosen: it is offered with nothing typed. */
const OPENS = /[.:<>[]\s?$/u;

/**
 * What may be written where the cursor is.
 *
 * @param context - the text, and where the cursor is in it
 * @param isExtended - whether it is a `.vdbml`
 *
 * @returns what is offered; nothing where a text is only read, or nothing was typed
 */
export const completeDbml = (
	{ explicit, pos, state }: CompletionContext,
	isExtended = false,
): CompletionResult | null => {
	const line = state.doc.lineAt(pos);
	const before = line.text.slice(0, pos - line.from);
	let start = before.length;

	while (start > 0 && LETTER.test(before[start - 1] ?? '')) start -= 1;

	const typed = before.slice(start);

	if (
		state.readOnly ||
		(!explicit && typed === '' && !OPENS.test(before)) ||
		// what a remark or a text says is of the person
		/\/\/|^[^']*'(?:[^']*'[^']*')*[^']*$/u.test(before)
	)
		return null;

	const options = wordsAt(state.doc.toString(), pos, isExtended).map(
		({ insert, kind, label }) => ({ apply: insert, label, type: kind }),
	);

	return options.length === 0
		? null
		: { from: pos - typed.length, options, validFor: /^[\p{L}\p{N}_]*$/u };
};

const aidsOf = (isExtended: boolean): Extension => [
	problemMarks((text) =>
		Promise.resolve(text).then((written) =>
			problemsOf(written, isExtended),
		),
	),
	suggestList([heeding((context) => completeDbml(context, isExtended))]),
];

/** What the editor knows of DBML: what is wrong on its line, and what fits at the cursor. */
export const dbmlAids = aidsOf(false);

/** The same, of a `.vdbml`. */
export const vdbmlAids = aidsOf(true);
