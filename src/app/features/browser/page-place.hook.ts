import { type RefObject, useEffect, useState } from 'react';
import { type BrowserPlace } from '../../ipc/ipc.model.ts';
import { ipc } from '../../ipc/ipc.ts';

/*
 * A page is a view of the system over the window: what the app draws there is under it.
 * So it goes where its pane is, and while something of the app is over it (a menu, a
 * dialog, a notice, a tab that is dragged) a picture of it takes its place.
 */

/** What the app may draw over a pane. */
const OVER =
	':popover-open, dialog[open], [role="region"] > [data-entered], [data-over-pages], [data-omnisearch], [data-drop]';

/** How many frames its place has to be the same in, to stop looking at it. */
const STILL = 4;

/** Where each page is asked to be, while it is on its way to where it was asked before. */
const wanted = new Map<string, BrowserPlace | null>();

/** Puts a page somewhere. One at a time: what is asked last is what is left. */
const put = async (id: string, place: BrowserPlace | null) => {
	const isOnItsWay = wanted.has(id);

	wanted.set(id, place);
	if (isOnItsWay) return;

	for (;;) {
		const next = wanted.get(id) ?? null;

		try {
			await ipc().browser.place(id, next);
		} catch {
			// a page that is gone has no place
		}
		if (wanted.get(id) === next) break;
	}
	wanted.delete(id);
};

const samePlace = (one: BrowserPlace | null, other: BrowserPlace | null) =>
	one === other ||
	(one !== null &&
		other !== null &&
		one.x === other.x &&
		one.y === other.y &&
		one.width === other.width &&
		one.height === other.height);

/** Whether something of the app is over a box. */
const isCovered = (box: DOMRect) =>
	[...document.querySelectorAll(OVER)].some((element) => {
		const over = element.getBoundingClientRect();

		return (
			over.width > 0 &&
			over.height > 0 &&
			over.left < box.right &&
			over.right > box.left &&
			over.top < box.bottom &&
			over.bottom > box.top
		);
	});

/**
 * Keeps a page where an element is.
 *
 * @param id - the pane of the page
 * @param host - the element
 * @param isOn - whether there is a page to be seen
 *
 * @returns the picture that takes its place, while something is over it
 */
export const usePagePlace = (
	id: string,
	host: RefObject<HTMLElement | null>,
	isOn: boolean,
) => {
	const [picture, setPicture] = useState<string>();

	useEffect(() => {
		const element = host.current;

		if (!element || !isOn) return;

		const { browser } = ipc();
		let placed: BrowserPlace | null | undefined;
		let isOver = false;
		let isLeft = false;
		let frame = 0;
		let still = 0;
		const place = (next: BrowserPlace | null) => {
			if (placed !== undefined && samePlace(placed, next)) return;

			placed = next;
			still = 0;
			void put(id, next);
		};
		const cover = async () => {
			const shot = await browser.shot(id).catch(() => undefined);

			// it may be uncovered by now, or not be here
			if (isLeft || !isOver) return;

			setPicture(shot);
			// the picture is drawn before the page goes: nothing blinks
			requestAnimationFrame(() =>
				requestAnimationFrame(() => {
					if (!isLeft && isOver) place(null);
				}),
			);
		};
		const look = () => {
			frame = 0;

			const box = element.getBoundingClientRect();
			const isShown = element.checkVisibility({
				visibilityProperty: true,
			});
			const wasOver = isOver;

			isOver = isShown && isCovered(box);
			if (isOver && !wasOver) void cover();
			if (!isOver) {
				const scale = globalThis.devicePixelRatio;
				const [x, y] = [box.left, box.top].map((edge) =>
					Math.round(edge * scale),
				) as [number, number];

				place(
					box.width < 1 || box.height < 1 || !isShown
						? null
						: {
								x,
								y,
								height: Math.round(box.bottom * scale) - y,
								width: Math.round(box.right * scale) - x,
							},
				);
				if (wasOver) setPicture(undefined);
			}

			// what moves goes on moving for a while: a bar that opens, a menu that leaves
			still += 1;
			if (still < STILL || isOver) frame = requestAnimationFrame(look);
		};
		const wake = () => {
			still = 0;
			frame ||= requestAnimationFrame(look);
		};
		const resized = new ResizeObserver(wake);
		const changed = new MutationObserver(wake);

		resized.observe(element);
		resized.observe(document.body);
		changed.observe(document.body, {
			attributes: true,
			childList: true,
			subtree: true,
		});
		// a popover that opens changes nothing of the page, and says so
		document.addEventListener('toggle', wake, true);
		document.addEventListener('transitionrun', wake, true);
		globalThis.addEventListener('resize', wake);
		look();

		return () => {
			isLeft = true;
			cancelAnimationFrame(frame);
			resized.disconnect();
			changed.disconnect();
			document.removeEventListener('toggle', wake, true);
			document.removeEventListener('transitionrun', wake, true);
			globalThis.removeEventListener('resize', wake);
			setPicture(undefined);
			void put(id, null);
		};
	}, [host, id, isOn]);

	return picture;
};
