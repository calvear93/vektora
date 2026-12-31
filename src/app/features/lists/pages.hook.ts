import { useState } from 'react';
import { pageOf } from '../agents/harness-list.model.ts';

/** From how many on a list goes by pages, and how many each has. */
export const PAGED_FROM = 10;
export const PAGE_SIZE = 8;

/** The page of a list that is on show, as `ListPager` takes it. */
export interface Paging {
	page: number;
	pages: number;
	total: number;
	goTo: (page: number) => void;
}

/**
 * A list by pages, once it is long enough: a short one is on show whole.
 *
 * @param all - the whole list
 * @param first - the page it opens on; one past the last is the last
 *
 * @returns what is on show of it, how many go before, and its pages
 */
export const usePages = <Item>(all: readonly Item[], first = 1) => {
	const [asked, goTo] = useState(first);
	const { items, page, pages } = pageOf(
		all,
		asked,
		all.length < PAGED_FROM ? PAGED_FROM : PAGE_SIZE,
	);
	const paging: Paging = { goTo, page, pages, total: all.length };

	return {
		/** How many of the list go before the first one on show. */
		before: (page - 1) * PAGE_SIZE,
		items,
		paging,
	};
};
