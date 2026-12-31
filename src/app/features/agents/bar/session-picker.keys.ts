/*
 * Changes the model or the effort of one session of Claude Code, going through its own
 * list with keys. The screen is read after each step: what chooses is only sent with the
 * value under the cursor, and never the key that would keep it for every session.
 */

import {
	pickerOn,
	placeIn,
	type SessionPicker,
} from './session-picker.model.ts';
import { type ScreenRow } from '../../terminal/claude-survey.model.ts';

/** What the list is read from and written to. */
export interface PickerScreen {
	read: () => readonly ScreenRow[];
	send: (keys: string) => void;
}

const ARROWS = {
	effort: { back: '\u001B[D', on: '\u001B[C' },
	model: { back: '\u001B[A', on: '\u001B[B' },
} as const;
const ESCAPE = '\u001B';

/** How long the list is waited for as it opens, and after a key. */
const OPENS = 4000;
const WAITS = 900;
const LOOKS = 40;
/** How many times the cursor is corrected before leaving it. */
const TRIES = 5;

const sleep = (ms: number) =>
	new Promise<void>((done) => {
		setTimeout(done, ms);
	});

const until = async (
	{ read }: PickerScreen,
	isReady: (now: SessionPicker | undefined) => boolean,
	limit: number,
) => {
	const end = performance.now() + limit;
	let now = pickerOn(read());

	while (!isReady(now) && performance.now() < end) {
		await sleep(LOOKS);
		now = pickerOn(read());
	}

	return now;
};

/**
 * How it ended: it was `chosen`; the list has `no` such value or no way to choose it for
 * this session alone, and was left; or the list was `lost`, and nothing else was sent.
 */
export type Picked = 'chosen' | 'lost' | 'no';

/**
 * Chooses a value for this session alone, in a list that was just asked for.
 *
 * @param screen - the screen of Claude
 * @param kind - which of the two lists
 * @param value - the value
 *
 * @returns how it ended
 */
export const pickHere = async (
	screen: PickerScreen,
	kind: SessionPicker['kind'],
	value: string,
): Promise<Picked> => {
	const isIt = (now: SessionPicker | undefined) => now?.kind === kind;
	const leave = async (): Promise<Picked> => {
		screen.send(ESCAPE);
		await until(screen, (now) => !isIt(now), WAITS);

		return 'no';
	};
	let now = await until(screen, isIt, OPENS);

	for (let tries = 0; tries <= TRIES; tries++) {
		if (!now || !isIt(now)) return 'lost';

		const from = now.options.findIndex(({ isCurrent }) => isCurrent);
		const to = placeIn(now, value);

		if (to === -1) return leave();
		if (from === to) {
			// the highest effort says another key than the rest
			if (!now.onlyHere) return leave();

			screen.send(now.onlyHere === 's' ? 's' : '\r');
			now = await until(screen, (then) => !isIt(then), WAITS);

			return isIt(now) ? leave() : 'chosen';
		}

		const { back, on } = ARROWS[kind];

		screen.send((to > from ? on : back).repeat(Math.abs(to - from)));
		now = await until(
			screen,
			(then) =>
				!isIt(then) || Boolean(then?.options[placeIn(then, value)]?.isCurrent),
			WAITS,
		);
	}

	return leave();
};
