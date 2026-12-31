const ESCAPE = 0x1b;
const BRACKET = 0x5b;
const LETTER_M = 0x6d;
const DIGIT_0 = 0x30;
/** The last of the characters a sequence takes between its start and its end: `?`. */
const LAST_PARAMETER = 0x3f;

/** The longest sequence that is waited for: no colour takes more. */
const LONGEST = 64;

/** Whether a code by itself gives the ground a colour, or takes it away. */
const isGround = (code: number) =>
	(code >= 40 && code <= 49 && code !== 48) || (code >= 100 && code <= 107);

/**
 * The parameters of a colour sequence without the ones of the ground.
 *
 * @param parameters - what is between `ESC [` and `m`
 *
 * @returns what is left; `null` when nothing is, and nothing is to be sent
 */
export const withoutGround = (parameters: string) => {
	// no parameters is `0`: everything back to how it was
	if (parameters === '') return '';

	const parts = parameters.split(';');
	const kept: string[] = [];

	for (let index = 0; index < parts.length; index++) {
		const part = parts[index];
		const code = Number(part.split(':', 1)[0]);
		// a colour of its own takes more: `5;n` or `2;r;g;b`, unless written with `:`
		const extra =
			(code === 38 || code === 48 || code === 58) && !part.includes(':')
				? parts[index + 1] === '2'
					? 4
					: 2
				: 0;

		if (code !== 48 && !isGround(code))
			kept.push(...parts.slice(index, index + extra + 1));

		index += extra;
	}

	return kept.length > 0 ? kept.join(';') : null;
};

/**
 * Takes the colours of the ground out of what a program prints, for the ground of the
 * terminal, and the material of the window behind it, to show through. It works on
 * bytes as they come: a sequence cut between two pieces is held for the next one.
 *
 * @returns what each piece goes through, in order; its grounds stay when it is told so
 */
export const createSeeThrough = () => {
	let held: number[] = [];

	return (bytes: Uint8Array, isKept = false): Uint8Array => {
		// most of what is printed has no colour in it
		if (held.length === 0 && !bytes.includes(ESCAPE)) return bytes;

		let input = bytes;

		if (held.length > 0) {
			input = new Uint8Array(held.length + bytes.length);
			input.set(held);
			input.set(bytes, held.length);
		}

		// what comes out is never longer than what came in: a sequence stays as it is,
		// loses some of its numbers, or goes
		const output = new Uint8Array(input.length);
		let length = 0;
		let index = 0;
		const copy = (from: number, to: number) => {
			output.set(input.subarray(from, to), length);
			length += to - from;
		};

		held = [];

		while (index < input.length) {
			if (input[index] !== ESCAPE) {
				// what is between two sequences goes as one piece
				const next = input.indexOf(ESCAPE, index);
				const to = next === -1 ? input.length : next;

				copy(index, to);
				index = to;
				continue;
			}

			let end = index + 2;

			if (index + 1 < input.length && input[index + 1] !== BRACKET) {
				output[length++] = input[index];
				index++;
				continue;
			}
			while (
				end < input.length &&
				input[end] >= DIGIT_0 &&
				input[end] <= LAST_PARAMETER
			)
				end++;

			if (end >= input.length && input.length - index < LONGEST) {
				held = [...input.subarray(index)];
				break;
			}

			const sequence = input.subarray(index, end + 1);
			const parameters = String.fromCodePoint(
				...sequence.subarray(2, -1),
			);

			if (input[end] === LETTER_M && /^[\d:;]*$/u.test(parameters)) {
				const kept = isKept ? parameters : withoutGround(parameters);

				if (kept !== null) {
					output[length++] = ESCAPE;
					output[length++] = BRACKET;
					// numbers and their marks: one byte each
					for (let at = 0; at < kept.length; at++)
						output[length++] = kept.codePointAt(at) ?? 0;
					output[length++] = LETTER_M;
				}
			} else copy(index, Math.min(end + 1, input.length));

			index = end + 1;
		}

		return output.subarray(0, length);
	};
};
