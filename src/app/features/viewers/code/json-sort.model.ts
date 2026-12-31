/** How deep what is sorted may go: past it, it is not a file a person wrote. */
const DEEPEST = 200;

/** A part of the text of an object: where one of its entries is. */
interface Entry {
	from: number;
	key: string;
	/** The entry again, with what it holds in order. */
	text: string;
	to: number;
}

/**
 * Puts the keys of a JSON in order, those of every object in it. Only the entries change
 * places: the spaces, the breaks and the numbers stay as they were written.
 *
 * @param source - the text
 *
 * @returns the text in order; nothing when it is not JSON (one with comments is not: they
 * would be left beside another key)
 */
export const sortJsonKeys = (source: string): string | undefined => {
	try {
		JSON.parse(source);
	} catch {
		return undefined;
	}

	// it is JSON: what follows only has to find where each thing ends
	const blank = (at: number) => {
		let end = at;

		while (/\s/u.test(source[end] ?? '')) end += 1;

		return end;
	};
	const stringEnd = (at: number) => {
		let end = at + 1;

		while (source[end] !== '"') end += source[end] === '\\' ? 2 : 1;

		return end + 1;
	};
	const value = (at: number, depth: number): { text: string; to: number } => {
		if (depth > DEEPEST) throw new RangeError('too deep');

		const first = source[at];

		if (first === '"') {
			const to = stringEnd(at);

			return { text: source.slice(at, to), to };
		}
		if (first !== '{' && first !== '[') {
			let to = at;

			while (to < source.length && !/[\s,\]}]/u.test(source[to]!))
				to += 1;

			return { text: source.slice(at, to), to };
		}

		const isObject = first === '{';
		const entries: Entry[] = [];
		let next = blank(at + 1);

		while (source[next] !== '}' && source[next] !== ']') {
			const from = next;
			let key = '';
			let start = from;

			if (isObject) {
				const end = stringEnd(from);

				key = JSON.parse(source.slice(from, end)) as string;
				start = blank(blank(end) + 1);
			}

			const held = value(start, depth + 1);

			entries.push({
				from,
				key,
				text: source.slice(from, start) + held.text,
				to: held.to,
			});
			next = blank(held.to);
			if (source[next] === ',') next = blank(next + 1);
		}

		const sorted = isObject
			? entries.toSorted((one, other) =>
					one.key < other.key ? -1 : one.key > other.key ? 1 : 0,
				)
			: entries;
		let text = '';
		let last = at;

		// each takes the place of another, between the same commas and breaks
		for (const [index, { from, to }] of entries.entries()) {
			text += source.slice(last, from) + sorted[index]!.text;
			last = to;
		}

		return { text: text + source.slice(last, next + 1), to: next + 1 };
	};

	try {
		const start = blank(0);
		const { text, to } = value(start, 0);

		return source.slice(0, start) + text + source.slice(to);
	} catch {
		return undefined;
	}
};
