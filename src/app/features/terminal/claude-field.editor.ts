import {
	type ClaudeField,
	type FieldPlace,
	stopAt,
	textBetween,
} from './claude-field.model.ts';

/** What the editor reads the box with, and gives its keys to. */
export interface FieldScreen {
	/** Whether the arrows are sent as an application asked for them. */
	isAppCursor: () => boolean;
	read: () => ClaudeField | undefined;
	send: (keys: string) => void;
}

const DELETE = '\u001B[3~';
/** What clears a line of the box, and at its start, takes the one before it. */
const KILL = '\u0015';

/** How often the screen is looked at, and how long Claude is given to draw. */
const LOOK = 8;
const PATIENCE = 2500;

/** How long what is drawn has to stay as it is: at the place it was sent to, or elsewhere. */
const CALM = 60;
const LONG_CALM = 200;

/** How many times the way to a place is put right before it is given up. */
const TRIES = 8;

/** How many times the letters between two places are counted. */
const COUNTS = 3;

/** How many lines are cleared at a time, and how many times. */
const KILLS = 20;
const ROUNDS = 40;

const sleep = (ms: number) =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, ms);
	});

const isSameText = (one: ClaudeField, other: ClaudeField) =>
	one.rows.length === other.rows.length &&
	one.rows.every((row, index) => row === other.rows[index]);

const isSame = (one: ClaudeField, other: ClaudeField) => {
	const [here, there] = [one, other].map(
		({ cursor, stops }) => stops[cursor],
	);

	return (
		isSameText(one, other) && here.row === there.row && here.x === there.x
	);
};

/**
 * Edits what is written to Claude, with the keys a person would use. How many letters
 * there are between two places cannot be known from the screen alone (a row that was cut
 * and one that ended look the same), so the cursor is taken there and seen to arrive.
 * Nothing is erased until it did.
 *
 * @param screen - how to read the box, and where its keys go
 *
 * @returns what can be done with it
 */
export const createFieldEditor = ({ isAppCursor, read, send }: FieldScreen) => {
	const arrows = (count: number) => {
		const key = `\u001B${isAppCursor() ? 'O' : '['}${count < 0 ? 'D' : 'C'}`;

		if (count !== 0) send(key.repeat(Math.abs(count)));
	};

	/**
	 * Waits for Claude to be done with the keys it was sent: it draws something else, and
	 * then nothing more. A busy one takes its time, and shows places on the way.
	 *
	 * @returns the box; nothing when it did not change
	 */
	const settled = async (
		was: ClaudeField,
		isExpected: (field: ClaudeField) => boolean,
	) => {
		const end = Date.now() + PATIENCE;
		let last: ClaudeField | undefined;
		let since = Date.now();

		while (Date.now() < end) {
			const field = read();

			if (!field || !last || !isSame(field, last)) {
				last = field;
				since = Date.now();
			} else if (
				!isSame(field, was) &&
				Date.now() - since >= (isExpected(field) ? CALM : LONG_CALM)
			)
				return field;

			await sleep(LOOK);
		}

		return undefined;
	};

	/**
	 * Takes the cursor to a place, with the text as it was.
	 *
	 * @returns how many letters it went over, before it or after it; nothing when it
	 * did not arrive
	 */
	const reach = async (place: FieldPlace, before: ClaudeField) => {
		let field = read();
		let went = 0;

		for (let tries = 0; tries < TRIES; tries += 1) {
			if (!field || !isSameText(field, before)) return undefined;

			const left = stopAt(field.stops, place) - field.cursor;

			if (left === 0) return went;

			arrows(left);
			went += left;
			// keys that were not seen to do anything may still come: no more are sent
			field = await settled(
				field,
				({ cursor, stops }) => cursor === stopAt(stops, place),
			);
		}

		return undefined;
	};

	/**
	 * Takes the cursor to a place.
	 *
	 * @param place - the place
	 *
	 * @returns whether it is there
	 */
	const goTo = async (place: FieldPlace) => {
		const before = read();

		return (
			before !== undefined && (await reach(place, before)) !== undefined
		);
	};

	/** Goes over so many letters at once, and tells whether that is where the place is. */
	const jump = async (count: number, place: FieldPlace) => {
		const field = read();

		if (!field) return false;

		const isThere = ({ cursor, stops }: ClaudeField) =>
			cursor === stopAt(stops, place);

		arrows(count);

		const after = await settled(field, isThere);

		return (
			after !== undefined && isSameText(after, field) && isThere(after)
		);
	};

	/**
	 * How many letters there are between two places, with the cursor left at the first. A way
	 * that had to be put right may have counted keys that did nothing: it is only believed
	 * once the same count goes there and back.
	 *
	 * @returns how many; nothing when it is not sure
	 */
	const count = async (
		from: FieldPlace,
		to: FieldPlace,
		before: ClaudeField,
	) => {
		const shown = stopAt(before.stops, to) - stopAt(before.stops, from);

		for (let tries = 0; tries < COUNTS; tries += 1) {
			if ((await reach(to, before)) === undefined) return undefined;

			const went = await reach(from, before);

			if (went === undefined || went >= 0) return undefined;
			if (-went === shown) return shown;
			if ((await jump(-went, to)) && (await jump(went, from)))
				return -went;
		}

		return undefined;
	};

	/**
	 * Erases what is between two places, and leaves the cursor there. When the cursor does
	 * not get to both, nothing is erased.
	 *
	 * @param from - the first place
	 * @param to - the last one
	 *
	 * @returns whether it was erased
	 */
	const erase = async (from: FieldPlace, to: FieldPlace) => {
		const before = read();

		if (!before) return false;

		const letters = await count(from, to, before);

		if (letters === undefined) return false;

		const there = read();

		if (!there || !isSameText(there, before)) return false;

		send(DELETE.repeat(letters));

		const after = await settled(there, () => false);

		return after !== undefined && !isSameText(after, before);
	};

	/**
	 * Erases all that is written, also what is not in sight.
	 *
	 * @returns whether nothing is left
	 */
	const clear = async () => {
		const isEmpty = (field: ClaudeField | undefined) =>
			field !== undefined && !field.isCut && field.stops.length === 1;

		for (let round = 0; round < ROUNDS; round += 1) {
			const field = read();

			if (!field) return false;
			if (isEmpty(field)) return true;

			// to its end first: it clears from there back
			arrows(field.stops.length - 1 - field.cursor);
			send(KILL.repeat(KILLS));
			// over what is in sight there may be more that reads the same
			if (!(await settled(field, isEmpty)) && !field.isCut) return false;
		}

		return isEmpty(read());
	};

	/**
	 * Writes a text where the cursor is. Its lines go one by one: Claude would take many
	 * at once as something pasted, and show a piece in their place.
	 *
	 * @param text - the text
	 */
	const type = (text: string) => {
		send(
			text
				.split(/\r\n|\r|\n/u)
				// what is not a letter would be a key
				.map((line) => line.replaceAll(/\p{Cc}/gu, ' '))
				.join('\u001B\r'),
		);
	};

	/**
	 * Takes a text from a place to another.
	 *
	 * @param from - where it starts
	 * @param to - where it ends
	 * @param place - where it goes, out of it
	 *
	 * @returns whether it was moved
	 */
	const move = async (
		from: FieldPlace,
		to: FieldPlace,
		place: FieldPlace,
	) => {
		const before = read();

		if (!before) return false;

		const start = stopAt(before.stops, from);
		const end = stopAt(before.stops, to);
		const target = stopAt(before.stops, place);

		if (target >= start && target <= end) return false;

		const text = textBetween(before, start, end);

		// written first, and erased after: what fails on the way loses nothing. The one
		// that goes last is written first, for the other place to stay where it is
		if (target > end) {
			if (!(await goTo(place))) return false;

			const there = read();

			type(text);
			// what was not seen written is not taken from where it was
			if (!there || !(await settled(there, () => false))) return false;

			return erase(from, to);
		}
		if (!(await erase(from, to))) return false;
		if (!(await goTo(place))) {
			// back where it was
			type(text);

			return false;
		}
		type(text);

		return true;
	};

	return { clear, erase, goTo, move, type };
};

export type FieldEditor = ReturnType<typeof createFieldEditor>;
