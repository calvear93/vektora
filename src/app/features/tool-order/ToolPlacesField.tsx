import { Button, Icon, type IconName } from '#libs/ui-core';
import { useSetAtom } from 'jotai';
import {
	type KeyboardEvent,
	type PointerEvent,
	useEffect,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { type Ghost, liftGhost } from '../drag/drag-ghost.ts';
import { pressToDrag } from '../drag/drag-press.ts';
import { SLIDES, useSlide } from '../drag/slide.hook.ts';
import { keepDraftPlacesAtom, useDraftPlaces } from './tool-order.hook.ts';
import {
	takeTool,
	type ToolPlace,
	type ToolPlaces,
	type ToolSet,
} from './tool-places.model.ts';
import styles from './ToolPlacesField.module.css';

const PLACES: readonly ToolPlace[] = ['bar', 'menu'];

export interface ToolPlacesFieldProps {
	/** Says how it is used, where nothing else does. */
	hint?: string;
	/** The buttons there are, and the bar they are of. */
	set: ToolSet;
	/** How a button is drawn and called. */
	lookOf: (id: string) => { icon: IconName; label: string };
}

/**
 * Which buttons of a bar are at hand and which wait in its menu: each is dragged from
 * one list to the other, or moved with the arrows. What changes is kept at once.
 *
 * @param props - the buttons of the bar
 *
 * @returns tool places field
 */
export const ToolPlacesField = ({
	hint,
	lookOf,
	set,
}: ToolPlacesFieldProps) => {
	const texts = useAppTexts().toolPlaces;
	const kept = useDraftPlaces(set);
	const keep = useSetAtom(keepDraftPlacesAtom);
	const root = useRef<HTMLDivElement>(null);
	/** The button that keeps the focus once it moved with the keyboard. */
	const moved = useRef<string | null>(null);
	const [draft, setDraft] = useState<{
		id: string;
		places: ToolPlaces;
	} | null>(null);
	const places = draft?.places ?? kept;
	const itemOf = (id: string) =>
		root.current?.querySelector<HTMLElement>(
			`[data-place-id="${CSS.escape(id)}"]`,
		);

	useSlide(root, `${places.bar.join(' ')}|${places.menu.join(' ')}`);

	useEffect(() => {
		if (!moved.current) return;

		// an element that moves in the page loses the focus
		itemOf(moved.current)?.focus();
		moved.current = null;
	});

	const start = (id: string, event: PointerEvent<HTMLElement>) => {
		const element = root.current;
		const from = places;
		let now = from;
		let ghost: Ghost;

		if (!element) return;

		pressToDrag(event, element, {
			onStart: ({ clientX: x, clientY: y }) => {
				ghost = liftGhost(itemOf(id)!, { x, y });
				setDraft({ id, places: from });
			},
			onMove: ({ clientX: x, clientY: y }) => {
				ghost.move({ x, y });

				// the list the pointer is over, or nearest to
				const far = (place: ToolPlace) => {
					const box = element
						.querySelector(`[data-place="${place}"]`)!
						.getBoundingClientRect();

					return Math.hypot(
						Math.max(box.left - x, 0, x - box.right),
						Math.max(box.top - y, 0, y - box.bottom),
					);
				};
				const place = far('bar') <= far('menu') ? 'bar' : 'menu';
				const others = [
					...element.querySelectorAll<HTMLElement>(
						`[data-place="${place}"] [data-place-id]`,
					),
				].filter((other) => other.dataset.placeId !== id);
				const at = others.filter((other) => {
					const box = other.getBoundingClientRect();

					return box.top + box.height / 2 < y;
				}).length;
				const next = takeTool(now, id, place, at);

				if (next === now) return;

				now = next;
				setDraft({ id, places: next });
			},
			onEnd: (isDropped) => {
				if (isDropped && now !== from) void keep(set.bar, now);
				if (!isDropped) setDraft({ id, places: from });
				// once the lists are drawn with it in its place
				requestAnimationFrame(() =>
					ghost.land(itemOf(id), () => setDraft(null)),
				);
			},
		});
	};
	const onKeyDown = (
		event: KeyboardEvent,
		id: string,
		place: ToolPlace,
		at: number,
	) => {
		if (event.ctrlKey || event.altKey || event.metaKey) return;

		const next =
			event.key === 'ArrowDown'
				? takeTool(places, id, place, at + 1)
				: event.key === 'ArrowUp'
					? takeTool(places, id, place, at - 1)
					: event.key === 'ArrowRight'
						? takeTool(places, id, 'menu', at)
						: event.key === 'ArrowLeft'
							? takeTool(places, id, 'bar', at)
							: null;

		if (!next) return;

		event.preventDefault();
		if (next === places) return;

		moved.current = id;
		void keep(set.bar, next);
	};

	return (
		<div className={styles.root} data-tool-places={set.bar} ref={root}>
			{hint && <p className={styles.hint}>{hint}</p>}
			{PLACES.map((place) => (
				<section
					aria-label={texts[place]}
					className={styles.place}
					data-place={place}
					key={place}
				>
					<h4>
						<Icon
							name={place === 'bar' ? 'pin' : 'more'}
							size='xs'
						/>
						{texts[place]}
					</h4>
					<ul>
						{places[place].map((id, at) => {
							const { icon, label } = lookOf(id);

							return (
								<li key={id}>
									<button
										className={styles.item}
										data-lifted={
											draft?.id === id || undefined
										}
										data-place-id={id}
										onKeyDown={(event) =>
											onKeyDown(event, id, place, at)
										}
										onPointerDown={(event) =>
											start(id, event)
										}
										title={texts.keys}
										type='button'
										{...{ [SLIDES]: id }}
									>
										<Icon
											className={styles.grip}
											name='grip'
											size='xs'
										/>
										<Icon name={icon} size='sm' />
										<span>{label}</span>
									</button>
								</li>
							);
						})}
						{places[place].length === 0 && (
							<li className={styles.empty}>{texts.empty}</li>
						)}
					</ul>
				</section>
			))}
			<Button
				className={styles.reset}
				icon='undo'
				onClick={() => void keep(set.bar, null)}
				size='sm'
				variant='ghost'
			>
				{texts.reset}
			</Button>
		</div>
	);
};
