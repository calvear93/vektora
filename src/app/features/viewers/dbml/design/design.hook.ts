import { useEffect, useRef, useState } from 'react';
import { type Point } from '../../shell/view.model.ts';
import { type DbmlEdit } from '../dbml.edit.ts';
import { type DbLayout, type DbSchema, readParseError } from '../dbml.model.ts';
import { type DesignTexts } from './design-texts.ts';
import {
	isMoving,
	NOTHING_CHOSEN,
	renamedIn,
	type Selection,
} from './design.model.ts';

/** How many things can be undone. */
const MOST_STEPS = 100;

/** The diagram as it was: its text, and where its boxes were. */
interface Step {
	layout: DbLayout;
	schema: DbSchema;
	text: string;
}

export interface DesignProps {
	/** Whether the file may have what is only of `.vdbml`. */
	isExtended: boolean;
	/** The name of the file, without its extension. */
	name: string;
	/** The diagram's own texts. */
	texts: DesignTexts;
	/** Asks for a name; nothing when the person goes back. */
	ask: (title: string) => Promise<string | null | undefined>;
	/** Takes the DBML that any program reads. */
	onPlain: (text: string) => void;
	/** Takes the text once something is done to it. */
	onText: (text: string) => void;
	/** Told of an edit a plain DBML has no words for. */
	onVdbml: (edits: readonly DbmlEdit[]) => void;
}

/** What is told with an edit. */
export interface EditOptions {
	/** Where the box that is made goes. */
	place?: Point;
	/** Where the boxes are now: an edit moves none of them. */
	places?: Record<string, Point>;
	/** What is said once it is done. */
	said?: string;
	/** What is chosen after it; by itself, the box that was made. */
	select?: Selection;
}

/**
 * What is done to a diagram, and undone: each edit is written in the text, with where the
 * boxes are, and goes back whole.
 *
 * @param own - the diagram as it is, and who is told of what changes
 *
 * @returns what does it, what is chosen, and whether there is something to undo
 */
export const useDesign = ({
	design,
	layout,
	onLayout,
	onRead,
	onSaid,
	schema,
	text,
}: {
	design: DesignProps | undefined;
	layout: DbLayout;
	onLayout: (layout: DbLayout, schema: DbSchema) => void;
	/** Told of what the text says, as soon as it is known. */
	onRead: (schema: DbSchema, text: string) => void;
	onSaid?: (words: string, isWrong?: boolean) => void;
	schema: DbSchema;
	text: string;
}) => {
	const [selection, select] = useState(NOTHING_CHOSEN);
	const [past, setPast] = useState<readonly Step[]>([]);
	const [ahead, setAhead] = useState<readonly Step[]>([]);
	/** The text as the last edit left it: the next one is of it, drawn or not. */
	const now = useRef<Step>({ layout, schema, text });
	/** The texts it wrote that have not come back yet, and the last one that did. */
	const sent = useRef<string[]>([]);
	const seen = useRef(text);
	const queue = useRef(Promise.resolve());

	useEffect(() => {
		if (text !== seen.current) {
			const at = sent.current.indexOf(text);

			seen.current = text;
			if (at === -1) {
				sent.current = [];
				// what the person writes is undone where it is written
				if (now.current.text !== text) {
					setPast([]);
					setAhead([]);
				}
			} else {
				sent.current.splice(0, at + 1);
			}
		}

		// while one is on its way, what it was made of is not what there is
		if (sent.current.length === 0) now.current = { layout, schema, text };
	}, [layout, schema, text]);

	const write = (written: string) => {
		sent.current.push(written);
		design?.onText(written);
	};

	const keep = () => {
		const before = now.current;

		setPast((steps) => [...steps, before].slice(-MOST_STEPS));
		setAhead([]);
	};

	const make = async (
		edits: readonly DbmlEdit[],
		{ place, places, said, select: next }: EditOptions,
	) => {
		if (!design) return;

		const { editDbml, EditRefused, needsVdbml } =
			await import('../dbml.edit.ts');

		if (!design.isExtended && edits.some(needsVdbml))
			return design.onVdbml(edits);

		const before = now.current;
		let step = before;
		let made: string | undefined;

		if (places && edits.some(isMoving))
			step = {
				...step,
				layout: {
					...step.layout,
					tables: { ...places, ...step.layout.tables },
				},
			};

		try {
			for (const edit of edits) {
				const done = editDbml(step.text, design.isExtended, edit);
				let moved = step.layout;

				if (done.was !== undefined && done.id !== undefined)
					moved = renamedIn(moved, done.was, done.id);
				if (place && done.id !== undefined && done.was === undefined)
					moved = {
						...moved,
						tables: { ...moved.tables, [done.id]: place },
					};
				made = done.id ?? made;
				step = {
					layout: moved,
					schema: done.schema,
					text: done.text,
				};
			}
		} catch (error) {
			return onSaid?.(
				error instanceof EditRefused
					? design.texts.refused[error.why]
					: design.texts.wrong(
							error instanceof Error
								? error.message
								: String(error),
						),
				true,
			);
		}

		if (step.text === before.text) return;

		keep();
		now.current = step;
		onRead(step.schema, step.text);
		write(step.text);
		if (step.layout !== before.layout) onLayout(step.layout, step.schema);
		if (next) select(next);
		else if (made !== undefined) select({ ids: [made] });
		if (said !== undefined) onSaid?.(said);
	};

	/** Writes the text again as a whole, from the last one there is. */
	const rewrite = async (
		change: (text: string) => Promise<{ said?: string; text: string }>,
	) => {
		if (!design) return;

		const before = now.current;

		try {
			const { said, text: made } = await change(before.text);

			if (made !== before.text) {
				const { parseDbml } = await import('../dbml.parse.ts');
				const read = parseDbml(made, design.isExtended);

				keep();
				now.current = { ...before, schema: read, text: made };
				onRead(read, made);
				write(made);
			}
			if (said !== undefined) onSaid?.(said);
		} catch (error) {
			onSaid?.(design.texts.wrong(readParseError(error)), true);
		}
	};

	const go = (
		from: readonly Step[],
		setFrom: typeof setPast,
		setTo: typeof setPast,
	) => {
		const step = from.at(-1);

		if (!step || !design) return;

		const before = now.current;

		setFrom(from.slice(0, -1));
		setTo((steps) => [...steps, before]);
		now.current = step;
		select(NOTHING_CHOSEN);
		onRead(step.schema, step.text);
		if (step.text !== before.text) write(step.text);
		onLayout(step.layout, step.schema);
	};

	return {
		canRedo: ahead.length > 0,
		canUndo: past.length > 0,
		redo: () => go(ahead, setAhead, setPast),
		select,
		selection,
		undo: () => go(past, setPast, setAhead),
		/** Does some things as one: they are undone together. */
		edit: (
			edits: DbmlEdit | readonly DbmlEdit[],
			options: EditOptions = {},
		) => {
			const all = Array.isArray(edits)
				? (edits as readonly DbmlEdit[])
				: [edits as DbmlEdit];

			// one after another: the next one is of the text this one leaves
			queue.current = queue.current.then(() => make(all, options));
		},
		/** Brings in a text what an edit has no words for; undone as one. */
		rewrite: (change: Parameters<typeof rewrite>[0]) => {
			queue.current = queue.current.then(() => rewrite(change));
		},
		/** Moves boxes, which is undone too. */
		move: (next: DbLayout) => {
			if (design) keep();
			now.current = { ...now.current, layout: next };
			onLayout(next, now.current.schema);
		},
	};
};

export type Design = ReturnType<typeof useDesign>;
