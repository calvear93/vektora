import { Pager } from '#libs/ui-core';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { PAGE_SIZE, type Paging } from './pages.hook.ts';

/**
 * The foot of a list by pages; nothing for one that has a single page.
 *
 * @param props - the pages, as `usePages` gives them
 *
 * @returns list pager
 */
export const ListPager = ({ goTo, page, pages, total }: Paging) => {
	const { noun } = useAppTexts().lists;

	return pages > 1 ? (
		<Pager
			noun={noun}
			onPageChange={goTo}
			page={page}
			pages={pages}
			size={PAGE_SIZE}
			total={total}
		/>
	) : null;
};
