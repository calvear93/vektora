import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { usePages } from './pages.hook.ts';
import { useParts } from './parts.hook.ts';

const numbers = (count: number) =>
	Array.from({ length: count }, (_, index) => index);

const settle = () => act(() => Promise.resolve());

describe(usePages, () => {
	// hooks
	afterEach(cleanup);

	// tests
	test('up to nine are on show whole; from ten on, by pages', () => {
		const { rerender, result } = renderHook(
			({ count }) => usePages(numbers(count)),
			{ initialProps: { count: 9 } },
		);

		expect(result.current.items).toHaveLength(9);
		expect(result.current.paging.pages).toBe(1);

		rerender({ count: 10 });
		expect(result.current.items).toStrictEqual(numbers(8));
		expect(result.current.paging).toMatchObject({ pages: 2, total: 10 });

		act(() => result.current.paging.goTo(2));
		expect(result.current.items).toStrictEqual([8, 9]);
		expect(result.current.before).toBe(8);

		// the page is gone with what was in it
		rerender({ count: 8 });
		expect(result.current.items).toStrictEqual(numbers(8));
		expect(result.current.before).toBe(0);
	});
});

describe(useParts, () => {
	// hooks
	afterEach(cleanup);

	const open = (initial: number[]) => {
		const list = { now: initial };
		const read = (limit: number, skip: number) =>
			Promise.resolve(list.now.slice(skip, skip + limit));

		return {
			list,
			...renderHook(
				(props: { isOn?: boolean; of?: string; turn?: string }) =>
					useParts({
						idOf: String,
						of: 'a',
						read,
						size: 3,
						...props,
					}),
				{ initialProps: {} },
			),
		};
	};

	// tests
	test('reads the first part, and the next when more is asked for', async () => {
		const { result } = open(numbers(5));

		expect(result.current.isRead).toBe(false);
		await settle();
		expect(result.current.items).toStrictEqual([0, 1, 2]);
		expect(result.current.hasMore).toBe(true);

		act(() => result.current.more());
		expect(result.current.isLoading).toBe(true);
		await settle();
		expect(result.current.items).toStrictEqual(numbers(5));
		expect(result.current.hasMore).toBe(false);
		expect(result.current.isLoading).toBe(false);
	});

	test('reads again as many as it had when it may have changed', async () => {
		const { list, rerender, result } = open(numbers(9));

		await settle();
		act(() => result.current.more());
		await settle();
		list.now = [100, ...numbers(9)];
		rerender({ turn: 'next' });
		await settle();

		expect(result.current.items).toStrictEqual([100, 0, 1, 2, 3, 4]);
	});

	test('a part that was on its way is not lost when it is read again', async () => {
		const { rerender, result } = open(numbers(9));

		await settle();
		act(() => result.current.more());
		rerender({ turn: 'next' });
		await settle();

		expect(result.current.items).toStrictEqual(numbers(6));
		expect(result.current.isLoading).toBe(false);
	});

	test('another list starts from nothing, and one out of sight is not read', async () => {
		const { rerender, result } = open(numbers(9));

		await settle();
		rerender({ isOn: false, of: 'b' });
		await settle();
		expect(result.current.isRead).toBe(false);

		rerender({ isOn: true, of: 'b' });
		await settle();
		expect(result.current.items).toStrictEqual([0, 1, 2]);
	});
});
