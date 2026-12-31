/*
 * What a program in a plain terminal says that is worth telling the person who looks
 * elsewhere. An agent started by the app tells its state through its hooks; a program
 * typed by hand only has what terminals have always had: the bell, a notice, and the
 * mark a shell leaves when a command ends.
 */

/** Why a terminal wants the person: the same reasons an agent has. */
export type TerminalAlertKind = 'done' | 'error' | 'waiting';

export interface TerminalAlert {
	kind: TerminalAlertKind;
	/** What the program said, when it said something. */
	message?: string;
}

/** A command shorter than this is not news when it ends, in milliseconds. */
export const LONG_COMMAND = 10_000;

/** The seconds a person may ask for: from one to an hour. */
export const LONG_COMMAND_RANGE = { max: 3600, min: 1 } as const;

/**
 * How long a command is to take to be news, from the settings.
 *
 * @param seconds - what the settings say
 *
 * @returns the time in milliseconds; the usual one for what is no such number
 */
export const longCommandOf = (seconds: unknown) =>
	typeof seconds === 'number' && Number.isFinite(seconds)
		? Math.min(
				LONG_COMMAND_RANGE.max,
				Math.max(LONG_COMMAND_RANGE.min, Math.round(seconds)),
			) * 1000
		: LONG_COMMAND;

/** The shapes of the cursor. */
export const CURSOR_STYLES = ['block', 'bar', 'underline'] as const;

/**
 * The shape of the cursor, from the settings.
 *
 * @param style - what the settings say
 *
 * @returns the shape; a block for what is none
 */
export const cursorStyleOf = (style: unknown) =>
	CURSOR_STYLES.find((known) => known === style) ?? 'block';

const MESSAGE_MAX = 200;

const clean = (text: string) =>
	[...text.replaceAll(/\s+/gu, ' ').trim()]
		// nothing a notice would act on
		.filter((letter) => letter >= ' ')
		.slice(0, MESSAGE_MAX)
		.join('');

/**
 * The notice of an escape sequence a program sent: `OSC 9;text` (iTerm2, Windows
 * Terminal), `OSC 777;notify;title;text` (rxvt) or `OSC 99;…;text` (kitty). The
 * `OSC 9;N;…` of ConEmu are not notices: they tell a folder or a progress.
 *
 * @param code - the number of the sequence
 * @param data - what follows it
 *
 * @returns the alert; nothing for a sequence that is not a notice
 */
export const noticeOf = (
	code: number,
	data: string,
): TerminalAlert | undefined => {
	if (code === 9) {
		if (/^\d+(?:;|$)/u.test(data)) return undefined;

		return { kind: 'waiting', message: clean(data) || undefined };
	}

	if (code === 777) {
		const [verb, title = '', ...body] = data.split(';');

		if (verb !== 'notify') return undefined;

		return {
			kind: 'waiting',
			message: clean(body.join(';') || title) || undefined,
		};
	}

	if (code === 99) {
		const at = data.indexOf(';');

		return {
			kind: 'waiting',
			message: (at === -1 ? '' : clean(data.slice(at + 1))) || undefined,
		};
	}

	return undefined;
};

/**
 * The alert of a command that ended, from the mark its shell left (`OSC 133;D;code`):
 * one that took long is news, as done or as failed.
 *
 * @param data - what follows `133;`
 * @param elapsed - how long ago the person sent the command, in milliseconds; nothing
 *   when they sent none
 * @param long - how long a command is to take to be news, in milliseconds
 *
 * @returns the alert; nothing for another mark or a short command
 */
export const commandAlert = (
	data: string,
	elapsed: number | undefined,
	long = LONG_COMMAND,
): TerminalAlert | undefined => {
	const [mark, code] = data.split(';');

	if (mark !== 'D' || elapsed === undefined || elapsed < long)
		return undefined;

	return { kind: code && code !== '0' ? 'error' : 'done' };
};
