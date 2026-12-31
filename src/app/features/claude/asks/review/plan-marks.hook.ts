import {
	type RefObject,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';
import { drawMarks } from './plan-marks.dom.ts';
import { type PlanMark } from './plan-review.model.ts';

/** The page of the plan, once it is there: what draws it is loaded apart. */
export const pageIn = (sheet: HTMLElement | null) =>
	sheet?.querySelector<HTMLElement>('article') ?? null;

const NO_SLOTS: ReadonlyMap<number, HTMLElement> = new Map();

/**
 * Keeps the corrections drawn over the page of a plan. The page is drawn by itself, and
 * goes on after that (the colours of its code, its diagrams): the corrections are drawn
 * again over what comes.
 *
 * @param sheet - what holds the page
 * @param marks - the corrections; the same ones while nothing of them changes
 *
 * @returns where the comment of each may be put, under what it is about
 */
export const usePlanMarks = (
	sheet: RefObject<HTMLElement | null>,
	marks: readonly PlanMark[],
) => {
	const [slots, setSlots] = useState(NO_SLOTS);
	const watching = useRef<MutationObserver>(null);
	const draw = useEffectEvent(() => {
		const page = pageIn(sheet.current);

		if (!page) return;

		const now = drawMarks(page, marks);

		// what was just drawn is not a change of the page
		watching.current?.takeRecords();
		setSlots(now.size > 0 ? now : NO_SLOTS);
	});

	useLayoutEffect(() => {
		// where the comments go is known once they are drawn on the page
		// eslint-disable-next-line react-hooks/set-state-in-effect -- see above
		draw();
	}, [marks]);

	useEffect(() => {
		const element = sheet.current;

		if (!element) return;

		const observer = new MutationObserver((changes) => {
			const page = pageIn(element);
			const isOfPage = changes.some(({ target }) => {
				const holder =
					target instanceof Element ? target : target.parentElement;

				// the page itself came, or something of it did: not what is put on it
				return (
					page &&
					(holder?.contains(page) ||
						(page.contains(holder) &&
							!holder?.closest('[data-plan-put]')))
				);
			});

			if (isOfPage) draw();
		});

		watching.current = observer;
		observer.observe(element, { childList: true, subtree: true });

		return () => observer.disconnect();
	}, [sheet]);

	return slots;
};
