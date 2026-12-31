/*
 * What differs between two lists of numbers, each number standing for a line or a
 * word. Lines go by histogram, the way git does with `--histogram`: a line that is
 * rare in both texts is what holds them together, and not the first brace that matches.
 * What has nothing rare, and words, go by the shortest edit (Myers).
 */

/** A part that differs: from here to there in one, and in the other. */
export interface Span {
	fromA: number;
	fromB: number;
	toA: number;
	toB: number;
}

type Range = readonly [fromA: number, toA: number, fromB: number, toB: number];

/** A line that is there more times than this tells nothing of where it goes. */
const RARE = 64;

/** How many edits are looked for before a part is given as changed whole. */
const EDITS = 1200;

/** Adds a span to the ones there are, joined to the one before when they touch. */
const add = (spans: Span[], [fromA, toA, fromB, toB]: Range) => {
	if (fromA === toA && fromB === toB) return;

	const last = spans.at(-1);

	if (last?.toA === fromA && last.toB === fromB) {
		last.toA = toA;
		last.toB = toB;
	} else spans.push({ fromA, fromB, toA, toB });
};

/**
 * The shortest way from one part to the other.
 *
 * @param a - the first list
 * @param b - the second
 * @param range - the parts of them
 * @param spans - where what differs is added, in order
 */
const byShortest = (
	a: Int32Array,
	b: Int32Array,
	[fromA, toA, fromB, toB]: Range,
	spans: Span[],
) => {
	const n = toA - fromA;
	const m = toB - fromB;
	const most = Math.min(n + m, EDITS);
	const middle = most + 1;
	const reach = new Int32Array(2 * most + 3);
	const steps: Int32Array[] = [];
	let edits = -1;

	search: for (let d = 0; d <= most; d++) {
		steps.push(reach.slice(middle - d - 1, middle + d + 2));
		for (let k = -d; k <= d; k += 2) {
			const at = middle + k;
			let x =
				k === -d || (k !== d && reach[at - 1] < reach[at + 1])
					? reach[at + 1]
					: reach[at - 1] + 1;

			while (x < n && x - k < m && a[fromA + x] === b[fromB + x - k]) x++;
			reach[at] = x;
			if (x >= n && x - k >= m) {
				edits = d;
				break search;
			}
		}
	}

	if (edits === -1) return add(spans, [fromA, toA, fromB, toB]);

	const found: Range[] = [];
	let x = n;
	let y = m;

	for (let d = edits; d > 0; d--) {
		const before = steps[d];
		const middleOf = d + 1;
		const k = x - y;
		const isDown =
			k === -d ||
			(k !== d && before[middleOf + k - 1] < before[middleOf + k + 1]);
		const kBefore = isDown ? k + 1 : k - 1;
		const xBefore = before[middleOf + kBefore];
		const yBefore = xBefore - kBefore;

		found.push(
			isDown
				? [xBefore, xBefore, yBefore, yBefore + 1]
				: [xBefore, xBefore + 1, yBefore, yBefore],
		);
		x = xBefore;
		y = yBefore;
	}

	for (const [oneFrom, oneTo, otherFrom, otherTo] of found.toReversed())
		add(spans, [
			fromA + oneFrom,
			fromA + oneTo,
			fromB + otherFrom,
			fromB + otherTo,
		]);
};

/**
 * The part both lists have that holds them together best: the one with the rarest
 * line, and the longest of those.
 *
 * @param a - the first list
 * @param b - the second
 * @param range - the parts of them
 * @param places - for each number the last place it is in `a`, and for each place the
 *   one before; as many as the numbers and the places there are. They are given back
 *   as they came
 * @param places.counts - how many times each number is in the part of `a`
 * @param places.heads - the first place each number is in, plus one
 * @param places.nexts - the next place of the same number, plus one
 *
 * @returns the part; `null` when they share nothing, `undefined` when all they share is
 *   there too many times
 */
const anchor = (
	a: Int32Array,
	b: Int32Array,
	[fromA, toA, fromB, toB]: Range,
	{
		counts,
		heads,
		nexts,
	}: { counts: Int32Array; heads: Int32Array; nexts: Int32Array },
): Range | null | undefined => {
	for (let at = toA - 1; at >= fromA; at--) {
		nexts[at] = heads[a[at]];
		heads[a[at]] = at + 1;
		counts[a[at]]++;
	}

	let best: Range | undefined;
	let isShared = false;
	let rarest = RARE + 1;

	for (let atB = fromB; atB < toB;) {
		let next = atB + 1;
		const count = counts[b[atB]];

		if (count > 0) isShared = true;
		if (count > 0 && count <= rarest)
			for (let head = heads[b[atB]]; head > 0; head = nexts[head - 1]) {
				let oneFrom = head - 1;
				let otherFrom = atB;
				let oneTo = head;
				let otherTo = atB + 1;
				let least = count;

				while (
					oneFrom > fromA &&
					otherFrom > fromB &&
					a[oneFrom - 1] === b[otherFrom - 1]
				) {
					oneFrom--;
					otherFrom--;
					least = Math.min(least, counts[a[oneFrom]]);
				}
				while (
					oneTo < toA &&
					otherTo < toB &&
					a[oneTo] === b[otherTo]
				) {
					least = Math.min(least, counts[a[oneTo]]);
					oneTo++;
					otherTo++;
				}
				next = Math.max(next, otherTo);
				if (
					least < rarest ||
					(least === rarest &&
						oneTo - oneFrom > (best ? best[1] - best[0] : 0))
				) {
					best = [oneFrom, oneTo, otherFrom, otherTo];
					rarest = least;
				}
			}
		atB = next;
	}

	for (let at = fromA; at < toA; at++) {
		heads[a[at]] = 0;
		counts[a[at]] = 0;
	}

	return best ?? (isShared ? undefined : null);
};

/** Leaves out what both have at the start and at the end. */
const trim = (
	a: Int32Array,
	b: Int32Array,
	[fromA, toA, fromB, toB]: Range,
): Range => {
	let [startA, endA, startB, endB] = [fromA, toA, fromB, toB];

	while (startA < endA && startB < endB && a[startA] === b[startB]) {
		startA++;
		startB++;
	}
	while (startA < endA && startB < endB && a[endA - 1] === b[endB - 1]) {
		endA--;
		endB--;
	}

	return [startA, endA, startB, endB];
};

/**
 * What differs between two lists of words.
 *
 * @param a - the first list, each word as a number
 * @param b - the second
 *
 * @returns the parts that differ, in order
 */
export const diffWords = (a: Int32Array, b: Int32Array) => {
	const spans: Span[] = [];
	const range = trim(a, b, [0, a.length, 0, b.length]);

	if (range[0] === range[1] || range[2] === range[3]) add(spans, range);
	else byShortest(a, b, range, spans);

	return spans;
};

/**
 * What differs between two lists of lines.
 *
 * @param a - the first list, each line as a number
 * @param b - the second
 * @param size - how many numbers there are: all are under it
 *
 * @returns the parts that differ, in order, none touching another
 */
export const diffLines = (a: Int32Array, b: Int32Array, size: number) => {
	const spans: Span[] = [];
	const places = {
		counts: new Int32Array(size),
		heads: new Int32Array(size),
		nexts: new Int32Array(a.length),
	};
	const left: Range[] = [[0, a.length, 0, b.length]];

	// what is left is taken from the end: the first part goes in last
	for (let range = left.pop(); range; range = left.pop()) {
		const trimmed = trim(a, b, range);
		const [fromA, toA, fromB, toB] = trimmed;

		if (fromA === toA || fromB === toB) {
			add(spans, trimmed);
			continue;
		}

		const held = anchor(a, b, trimmed, places);

		if (held === null) add(spans, trimmed);
		else if (held)
			left.push(
				[held[1], toA, held[3], toB],
				[fromA, held[0], fromB, held[2]],
			);
		else byShortest(a, b, trimmed, spans);
	}

	return spans;
};
