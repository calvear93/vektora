/*
 * Chooses with keys one of the things Claude Code offers. The screen is read after each
 * step: the key that writes it is only sent with that one chosen, and never the one that
 * would send the message.
 */
import {
	type ClaudeOffer,
	type ClaudeOffers,
	isSameOffer,
} from './claude-offers.model.ts';

/** What the list is read from and written to. */
export interface OffersScreen {
	read: () => ClaudeOffers | undefined;
	send: (keys: string) => void;
}

const UP = '\u001B[A';
const DOWN = '\u001B[B';
const WRITES = '\t';

/** How long the screen is waited for after a key, and how often it is read. */
const WAITS = 700;
const LOOKS = 30;
/** How many times the choice is corrected before leaving it. */
const TRIES = 4;

const sleep = (ms: number) =>
	new Promise<void>((done) => {
		setTimeout(done, ms);
	});

const plain = (path: string) => path.replaceAll('\\', '/');

/**
 * Whether what is written is only the start of a file that is still offered. Claude writes
 * first what the files it offers have in common, and the chosen one with the next key.
 */
const isHalfWritten = (now: ClaudeOffers, wanted: ClaudeOffer) => {
	// a long name is cut in the middle: only what is before the cut can be compared
	const [start] = plain(wanted.name).split('…');

	return (
		wanted.kind !== 'command' &&
		plain(now.named).length < plain(wanted.name).length &&
		start.startsWith(plain(now.named)) &&
		now.offers.some((offer) => isSameOffer(offer, wanted))
	);
};

/**
 * Has Claude write one of the things it offers.
 *
 * @param screen - the screen of Claude
 * @param wanted - the one that was chosen
 *
 * @returns whether it was written; it is not when it is no longer offered
 */
export const chooseOffer = async (
	{ read, send }: OffersScreen,
	wanted: ClaudeOffer,
) => {
	const isChosen = (now: ClaudeOffers | undefined) =>
		now?.offers.some(
			(offer) => offer.isCurrent && isSameOffer(offer, wanted),
		) ?? false;

	for (let tries = 0; tries < TRIES; tries++) {
		const now = read();

		if (now && isChosen(now)) {
			send(WRITES);

			const until = performance.now() + WAITS;
			let after = read();

			while (after?.named === now.named && performance.now() < until) {
				await sleep(LOOKS);
				after = read();
			}

			if (!after) return true;
			// nothing changed: the key is not sent again without knowing
			if (after.named === now.named) return false;
			if (!isHalfWritten(after, wanted)) return true;

			continue;
		}

		// with none chosen yet, the first step goes to the first one
		const from =
			now?.offers.findIndex(({ isCurrent }) => isCurrent) ?? -1;
		const to =
			now?.offers.findIndex((offer) => isSameOffer(offer, wanted)) ?? -1;

		if (to === -1) return false;

		send((to > from ? DOWN : UP).repeat(Math.abs(to - from)));

		const end = performance.now() + WAITS;

		while (!isChosen(read()) && performance.now() < end)
			await sleep(LOOKS);
	}

	return false;
};
