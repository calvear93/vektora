import { describe, expect, test, vi } from 'vitest';
import { firstPart, nextPart, type ReadPart } from './parts.model.ts';

const idOf = (item: string) => item;

/** Reads a list as it is at that moment. */
const reader = (list: () => readonly string[]) =>
	vi.fn<ReadPart<string>>((limit, skip) =>
		Promise.resolve(list().slice(skip, skip + limit)),
	);

const letters = [...'abcdefghij'];

describe('a list by parts', () => {
	test('its start says whether there may be more', async () => {
		const read = reader(() => letters);

		await expect(firstPart(read, 4)).resolves.toStrictEqual({
			hasMore: true,
			items: [...'abcd'],
		});
		await expect(firstPart(read, 40)).resolves.toStrictEqual({
			hasMore: false,
			items: letters,
		});
	});

	test('each part goes on where the one before ended, up to the last', async () => {
		const read = reader(() => letters);
		let part = await firstPart(read, 4);

		while (part.hasMore)
			part = await nextPart(part.items, { idOf, read, size: 4 });

		expect(part.items).toStrictEqual(letters);
		expect(read).toHaveBeenCalledTimes(3);
	});

	test.each([
		{ change: 'one more at its start', next: ['new', ...letters] },
		{ change: 'one gone from its start', next: letters.slice(1) },
		{ change: 'one in the middle', next: [...'abcXdefghij'] },
		{ change: 'nothing left', next: [] },
	])('one that changed is read from its start: $change', async ({ next }) => {
		let list: readonly string[] = letters;
		const read = reader(() => list);
		const { items } = await firstPart(read, 4);

		list = next;
		await expect(
			nextPart(items, { idOf, read, size: 4 }),
		).resolves.toStrictEqual({
			hasMore: next.length >= 8,
			items: next.slice(0, 8),
		});
	});

	test('one that is known and comes again is a change too', async () => {
		let list = letters;
		const read = reader(() => list);
		const { items } = await firstPart(read, 4);

		// the fourth is where it was, and what was first is now after it
		list = [...'xbcdaefg'];
		await expect(
			nextPart(items, { idOf, read, size: 2 }),
		).resolves.toStrictEqual({ hasMore: true, items: [...'xbcdae'] });
	});
});
