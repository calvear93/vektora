/** The constants of SHA-256: the fractions of the cube roots of the first 64 primes. */
const PRIMES: number[] = [];

for (let candidate = 2; PRIMES.length < 64; candidate += 1)
	if (PRIMES.every((prime) => candidate % prime !== 0))
		PRIMES.push(candidate);

const fraction = (value: number) =>
	Math.floor((value - Math.floor(value)) * 2 ** 32);

const ROUNDS = PRIMES.map((prime) => fraction(Math.cbrt(prime)));

const START = PRIMES.slice(0, 8).map((prime) => fraction(Math.sqrt(prime)));

const turn = (word: number, by: number) => (word >>> by) | (word << (32 - by));

/**
 * The SHA-256 of a text, at once: the one of the browser is only given later, and what
 * asks for it here decides whether something may run now.
 *
 * @param text - the text
 *
 * @returns its digest, in hexadecimal
 */
export const sha256 = (text: string) => {
	const bytes = new TextEncoder().encode(text);
	const blocks = new Uint8Array(Math.ceil((bytes.length + 9) / 64) * 64);
	const view = new DataView(blocks.buffer);
	const words = new Int32Array(64);
	const state = Int32Array.from(START);

	blocks.set(bytes);
	blocks[bytes.length] = 0x80;
	view.setUint32(blocks.length - 8, Math.floor(bytes.length / 2 ** 29));
	view.setUint32(blocks.length - 4, bytes.length * 8);

	for (let block = 0; block < blocks.length; block += 64) {
		for (let at = 0; at < 64; at += 1) {
			if (at < 16) {
				words[at] = view.getInt32(block + at * 4);
				continue;
			}

			const early = words[at - 15]!;
			const late = words[at - 2]!;

			words[at] =
				words[at - 16]! +
				words[at - 7]! +
				(turn(early, 7) ^ turn(early, 18) ^ (early >>> 3)) +
				(turn(late, 17) ^ turn(late, 19) ^ (late >>> 10));
		}

		let [a, b, c, d, e, f, g, h] = state as unknown as [
			number,
			number,
			number,
			number,
			number,
			number,
			number,
			number,
		];

		for (let at = 0; at < 64; at += 1) {
			const first =
				h +
				(turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) +
				((e & f) ^ (~e & g)) +
				ROUNDS[at]! +
				words[at]!;
			const second =
				(turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) +
				((a & b) ^ (a & c) ^ (b & c));

			h = g;
			g = f;
			f = e;
			e = (d + first) | 0;
			d = c;
			c = b;
			b = a;
			a = (first + second) | 0;
		}

		for (const [at, value] of [a, b, c, d, e, f, g, h].entries())
			state[at] = state[at]! + value;
	}

	return [...state]
		.map((word) => (word >>> 0).toString(16).padStart(8, '0'))
		.join('');
};
