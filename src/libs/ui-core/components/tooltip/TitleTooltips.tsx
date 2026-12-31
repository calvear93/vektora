import { useEffect, useRef, useState } from 'react';
import { Popup } from '../../internal/popup/Popup.tsx';
import { setOrigin } from './tooltip.motion.ts';
import styles from './Tooltip.module.css';

/** How long the pointer rests on something before its hint shows. */
const DELAY = 450;

/** A hint that follows another one this soon shows at once. */
const WARM_FOR = 400;

/**
 * The same for what is in a list that is gone through (`data-slow-hint`): its hint would
 * cover the rows beside it, so each one waits, whatever was in sight before.
 */
const SLOW_DELAY = 900;

/** How often it is looked at whether what a hint is about is still there. */
const LOOK = 200;

/** What is said, and which one it is: each is a bubble of its own. */
interface Hint {
	id: number;
	isOpen: boolean;
	text: string;
}

/** A frame has a title for who cannot see it: it says nothing to the pointer. */
const TITLED = '[title]:not(iframe, [title=""])';

/**
 * Whether a Tooltip or a HoverCard is about an element, however deep it is in its control.
 * What is inside the bubble or the card itself is not: it may have hints of its own.
 */
const isHinted = (element: Element) => {
	const hinted = element.closest('[data-hinted]');
	const popup = element.closest('[popover]');

	return hinted !== null && !(popup && hinted.contains(popup));
};

/**
 * Draws the `title` of everything on the page as the hints of the kit, in place of the
 * ones of the system, which have their own look and time. It is put once, near the
 * root: whatever has a `title`, of the app or of the kit, needs nothing else.
 *
 * What has a Tooltip or a HoverCard of its own around it is left to it.
 *
 * While the pointer is on it the title is taken off its element, and it is given back
 * when it leaves: who cannot see the hint finds it where it always was.
 *
 * @returns the hint in sight, or nothing
 */
export const TitleTooltips = () => {
	const anchor = useRef<Element>(null);
	const bubble = useRef<HTMLDivElement>(null);
	const [hint, setHint] = useState<Hint>({ id: 0, isOpen: false, text: '' });

	useEffect(() => {
		const node = bubble.current;

		if (hint.isOpen && node && anchor.current instanceof HTMLElement)
			setOrigin(node, anchor.current);
	}, [hint]);

	useEffect(() => {
		let held: { element: Element; title: string } | undefined;
		let timer: ReturnType<typeof setTimeout> | undefined;
		let watching: ReturnType<typeof setInterval> | undefined;
		let isShown = false;
		let goneAt = Number.NEGATIVE_INFINITY;

		const leave = () => {
			clearTimeout(timer);
			clearInterval(watching);
			if (!held) return;
			// what the app wrote meanwhile is the newer one
			if (!held.element.hasAttribute('title'))
				held.element.setAttribute('title', held.title);
			held.element.removeAttribute('data-title');
			held = undefined;
			if (isShown) goneAt = performance.now();
			isShown = false;
			setHint((last) =>
				last.isOpen ? { ...last, isOpen: false } : last,
			);
		};

		const take = (element: Element) => {
			const title = element.getAttribute('title') ?? '';

			// it can still be found by it meanwhile
			element.setAttribute('data-title', title);
			element.removeAttribute('title');
			held = { element, title };

			return title;
		};

		const over = ({ target }: Event) => {
			if (!(target instanceof Element)) return;

			// the title was changed while its hint was in sight
			if (held?.element.contains(target)) {
				if (held.element.hasAttribute('title')) {
					const title = take(held.element);

					if (isShown)
						setHint(({ id, text }) => ({
							id,
							isOpen: title !== '',
							text: title || text,
						}));
				}
				if (!target.closest(TITLED)) return;
			}

			leave();

			const element = target.closest(TITLED);

			if (!element) return;

			take(element);

			// what is around it says more than its title: two hints would be one over the
			// other. The title is off all the same, or the system would draw it
			if (isHinted(element)) return;

			timer = setTimeout(
				() => {
					if (!held?.element.isConnected) return;

					const text = held.title;

					anchor.current = held.element;
					isShown = true;
					setHint(({ id }) => ({ id: id + 1, isOpen: true, text }));
					// one that is taken from under the pointer says nothing
					watching = setInterval(() => {
						if (!held?.element.isConnected) leave();
					}, LOOK);
				},
				element.closest('[data-slow-hint]')
					? SLOW_DELAY
					: performance.now() - goneAt < WARM_FOR
						? 0
						: DELAY,
			);
		};
		const out = ({ relatedTarget }: PointerEvent) => {
			if (!(relatedTarget instanceof Element)) leave();
		};

		document.addEventListener('pointerover', over);
		document.addEventListener('pointerout', out);
		document.addEventListener('pointerdown', leave, true);
		document.addEventListener('scroll', leave, true);
		document.addEventListener('keydown', leave, true);
		window.addEventListener('blur', leave);

		return () => {
			leave();
			document.removeEventListener('pointerover', over);
			document.removeEventListener('pointerout', out);
			document.removeEventListener('pointerdown', leave, true);
			document.removeEventListener('scroll', leave, true);
			document.removeEventListener('keydown', leave, true);
			window.removeEventListener('blur', leave);
		};
	}, []);

	return (
		<span className={styles.root} role='presentation'>
			{/* the element keeps its title for who cannot see: this is only for the eyes */}
			<Popup
				align='center'
				anchor={anchor}
				aria-hidden
				className={styles.content}
				data-arrow
				data-title-hint=''
				gap={0}
				// another hint is another bubble: one that went straight from a control to
				// the next would stay where it was
				key={hint.id}
				minHeight={0}
				open={hint.isOpen}
				ref={bubble}
				side='top'
			>
				<span className={styles.bubble} data-glass data-lines=''>
					{hint.text}
				</span>
			</Popup>
		</span>
	);
};
