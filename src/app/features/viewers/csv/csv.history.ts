import { applyChanges, invertChanges, type TextChange } from './csv.edit.ts';
import { type CsvLook } from './csv-look.store.ts';

/** Something that was done to a table, to take it back or do it again. */
export interface CsvStep {
	changes: readonly TextChange[];
	/** What else it changed: how the file is read, before and after. */
	looks?: readonly [before: CsvLook, after: CsvLook];
	/** Whether the rows are the same ones: they can stay in the order they were. */
	hasSameRows: boolean;
	/** Whether the columns are other ones: what was asked of each is of another. */
	hasOtherColumns?: boolean;
}

/** A step taken back or done again: the text it leaves. */
export interface CsvTurn extends Pick<
	CsvStep,
	'hasOtherColumns' | 'hasSameRows'
> {
	text: string;
	look?: CsvLook;
}

/** How many steps can be taken back. */
const KEPT = 200;

/**
 * What was done to the text of a table. It is of that text alone: once something else
 * changes it, there is nothing to go back to.
 *
 * @returns what keeps the steps, and what goes along them
 */
export const createCsvHistory = () => {
	let done: CsvStep[] = [];
	let undone: CsvStep[] = [];
	let known: string | undefined;

	/** Goes one step along, from a text it knows. */
	const go = (
		text: string,
		[from, to]: [CsvStep[], CsvStep[]],
		side: 0 | 1,
	): CsvTurn | undefined => {
		const step = text === known ? from.pop() : undefined;

		if (!step) return undefined;

		to.push({ ...step, changes: invertChanges(text, step.changes) });
		known = applyChanges(text, step.changes);

		return {
			hasOtherColumns: step.hasOtherColumns,
			hasSameRows: step.hasSameRows,
			look: step.looks?.[side],
			text: known,
		};
	};

	return {
		redo: (text: string) => go(text, [undone, done], 1),
		undo: (text: string) => go(text, [done, undone], 0),
		/** Makes some changes to a text, and keeps them. */
		push: (text: string, step: CsvStep) => {
			if (text !== known) done = [];

			done = [
				...done.slice(1 - KEPT),
				{ ...step, changes: invertChanges(text, step.changes) },
			];
			undone = [];
			known = applyChanges(text, step.changes);

			return known;
		},
	};
};

export type CsvHistory = ReturnType<typeof createCsvHistory>;
