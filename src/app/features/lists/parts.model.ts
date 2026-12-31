/** What was read of a list that comes by parts. */
export interface Part<Item> {
	/** Whether there may be more past the last one. */
	hasMore: boolean;
	items: Item[];
}

/** Reads some of a list, past the ones skipped. */
export type ReadPart<Item> = (limit: number, skip: number) => Promise<Item[]>;

/**
 * The start of a list.
 *
 * @param read - reads some of it
 * @param count - how many are wanted
 *
 * @returns the first ones, and whether there may be more
 */
export const firstPart = async <Item>(
	read: ReadPart<Item>,
	count: number,
): Promise<Part<Item>> => {
	const items = await read(count, 0);

	return { hasMore: items.length >= count, items };
};

/**
 * A list with one more part. The last one that is known is asked for again with it: when
 * it is not where it was, or one that is known comes again, the list changed meanwhile,
 * and all that was read of it is read from its start. So nothing is repeated or missed.
 *
 * @param held - what is known of the list
 * @param options - how it is read
 * @param options.idOf - tells one from the others
 * @param options.read - reads some of it
 * @param options.size - how many more are wanted
 *
 * @returns the list, longer, and whether there may be more
 */
export const nextPart = async <Item>(
	held: readonly Item[],
	{
		idOf,
		read,
		size,
	}: {
		read: ReadPart<Item>;
		size: number;
		idOf: (item: Item) => string;
	},
): Promise<Part<Item>> => {
	const last = held.at(-1);

	if (last === undefined) return firstPart(read, size);

	const [again, ...items] = await read(size + 1, held.length - 1);
	const known = new Set(held.map(idOf));

	return again !== undefined &&
		idOf(again) === idOf(last) &&
		!items.some((item) => known.has(idOf(item)))
		? { hasMore: items.length >= size, items: [...held, ...items] }
		: firstPart(read, held.length + size);
};
