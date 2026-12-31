/** What keeps a file from being read. */
export type ReadProblem =
	/** It is neither JSON nor YAML, or it is broken. */
	'broken' | 'tooDeep' | 'tooLarge';

/** What some programs write before a text, to say how it is encoded. */
const BOM = String.fromCodePoint(65_279);

/** The most letters a file may have; YAML takes much longer to be read. */
export const MOST_JSON = 20_000_000;
export const MOST_YAML = 4_000_000;

/** How deep a file may go, and how many values it may have, each time it is used. */
export const MOST_DEEP = 100;
export const MOST_VALUES = 1_000_000;

/**
 * Says whether a value is one to go over: one that goes too deep would end what does it,
 * and an alias of YAML may stand for the same list a million times.
 *
 * @param value - what was read
 *
 * @returns what is wrong with it, or nothing
 */
export const measure = (value: unknown): ReadProblem | null => {
	const left: Array<[value: unknown, depth: number]> = [[value, 0]];
	let count = 0;

	for (let next = left.pop(); next; next = left.pop()) {
		const [held, depth] = next;

		count += 1;

		if (count > MOST_VALUES) return 'tooLarge';
		if (typeof held !== 'object' || held === null) continue;
		if (depth >= MOST_DEEP) return 'tooDeep';

		for (const inner of Object.values(held)) left.push([inner, depth + 1]);
	}

	return null;
};

const readYaml = async (
	text: string,
): Promise<{ problem: ReadProblem } | { value: unknown }> => {
	if (text.length > MOST_YAML) return { problem: 'tooLarge' };

	const { parseDocument } = await import('yaml');

	try {
		const document = parseDocument(text, {
			logLevel: 'silent',
			merge: true,
			prettyErrors: false,
			// it compares each key with every other: a long map would never end
			uniqueKeys: false,
		});

		if (document.errors.length > 0) return { problem: 'broken' };

		return { value: document.toJS({ maxAliasCount: 100 }) as unknown };
	} catch (error) {
		// it goes in by calling itself: one that is too deep ends there
		if (error instanceof RangeError) return { problem: 'tooDeep' };
		if (error instanceof ReferenceError) return { problem: 'tooLarge' };

		return { problem: 'broken' };
	}
};

/**
 * Reads a file of another program, JSON or YAML. What reads YAML is only loaded for it.
 *
 * @param text - the file
 *
 * @returns what it says, or what is wrong with it
 */
export const readText = async (
	text: string,
): Promise<{ problem: ReadProblem } | { value: unknown }> => {
	if (text.length > MOST_JSON) return { problem: 'tooLarge' };

	const plain = text.startsWith(BOM) ? text.slice(1) : text;
	let read: { problem: ReadProblem } | { value: unknown };

	try {
		read = { value: JSON.parse(plain) as unknown };
	} catch {
		read = await readYaml(plain);
	}

	if ('problem' in read) return read;

	const problem = measure(read.value);

	return problem ? { problem } : read;
};
