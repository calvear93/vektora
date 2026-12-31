import { Button, Icon, Spinner, Textarea } from '#libs/ui-core';
import {
	type KeyboardEvent,
	lazy,
	type MouseEvent,
	type PointerEvent,
	Suspense,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useAppTexts } from '../../../../i18n/texts.hook.ts';
import { MENU_ICONS } from '../../../menus/menu-icons.ts';
import { type MenuItem } from '../../../menus/menu.model.ts';
import {
	blockOf,
	isHeading,
	isOver,
	MARK,
	readRange,
	sectionOf,
	selectionIn,
} from './plan-marks.dom.ts';
import { pageIn, usePlanMarks } from './plan-marks.hook.ts';
import {
	addMark,
	inReadingOrder,
	type MarkKind,
	type PlanMark,
	stackNotes,
} from './plan-review.model.ts';
import { MARK_ICONS, PlanNote } from './PlanNote.tsx';
import styles from './PlanReview.module.css';

// what draws Markdown is heavy, and most asks are commands
const PlanText = lazy(async () => {
	const { PlanText: Text } = await import('../PlanText.tsx');

	return { default: Text };
});

const KINDS = ['remove', 'replace', 'comment'] as const;

/** The key of each correction, while something is selected. */
const KEYS: Record<MarkKind, string> = {
	comment: 'c',
	remove: 'd',
	replace: 'r',
};

/** The least room for the notes to be at the side of the text, in pixels. */
const ROOM = 900;

/** Where something floats over the sheet, from its corner. */
interface Point {
	x: number;
	y: number;
}

/** A piece of the plan that something is about to be said of. */
type Piece = Pick<PlanMark, 'quote' | 'spans'>;

/** What is being written of a piece. */
interface Writing extends Piece {
	at: Point;
	kind: 'comment' | 'replace';
	text: string;
	/** The correction that is changed; a new one without it. */
	id?: number;
}

export interface PlanSheetProps {
	cwd: string;
	marks: readonly PlanMark[];
	/** The plan, in Markdown. */
	plan: string;
	onChange: (marks: PlanMark[]) => void;
	/** Opens the menu of the card, with these entries first. */
	onMenu: (event: MouseEvent<HTMLElement>, first: MenuItem[]) => void;
}

/**
 * A plan as a document that is corrected: what is selected, or what is under the
 * pointer, is struck, replaced or commented, and it is seen on the text itself, with its
 * notes at the margin when there is room for them.
 *
 * @param props - the plan and its corrections
 *
 * @returns plan sheet
 */
export const PlanSheet = ({
	cwd,
	marks,
	onChange,
	onMenu,
	plan,
}: PlanSheetProps) => {
	const { asks } = useAppTexts();
	const texts = asks.correct;
	const sheet = useRef<HTMLDivElement>(null);
	const margin = useRef<HTMLElement>(null);
	const float = useRef<HTMLDivElement>(null);
	const [isWide, setWide] = useState(false);
	const [lit, setLit] = useState<number | null>(null);
	/** What is selected, and where what can be done with it shows. */
	const [picked, setPicked] = useState<(Piece & { at: Point }) | null>(null);
	const [writing, setWriting] = useState<Writing | null>(null);
	// the piece that is written of is seen while it is
	const drawn = useMemo(
		() =>
			writing && writing.id === undefined
				? [
						...marks,
						{
							id: 0,
							kind: 'comment' as const,
							quote: writing.quote,
							spans: writing.spans,
							text: '',
						},
					]
				: marks,
		// what is written changes at every key, and the piece does not
		// eslint-disable-next-line react-hooks/exhaustive-deps -- see above
		[marks, writing?.spans, writing?.id],
	);
	const slots = usePlanMarks(sheet, drawn);
	const ordered = inReadingOrder(marks);

	const pointIn = (x: number, y: number): Point => {
		const box = sheet.current!.getBoundingClientRect();

		return { x: x - box.left, y: y - box.top };
	};
	const markNodes = (id: number) => [
		...(sheet.current?.querySelectorAll<HTMLElement>(
			`mark[data-plan-mark="${id}"]`,
		) ?? []),
	];
	const add = (kind: MarkKind, { quote, spans }: Piece, text = '') => {
		onChange(addMark(marks, { kind, quote, spans, text }));
		document.getSelection()?.removeAllRanges();
		setPicked(null);
	};
	const drop = (id: number) => {
		onChange(marks.filter((mark) => mark.id !== id));
		setWriting(null);
	};
	/** Does a correction, or asks for the words it needs. */
	const correct = (kind: MarkKind, piece: Piece, at: Point) => {
		setPicked(null);
		if (kind === 'remove') return add(kind, piece);

		setWriting({
			at,
			kind,
			quote: piece.quote,
			spans: piece.spans,
			text: kind === 'replace' ? piece.quote : '',
		});
	};
	const stopWriting = () => {
		setWriting(null);
		sheet.current?.closest<HTMLElement>('[data-ask]')?.focus();
	};
	const keep = () => {
		if (!writing?.text.trim()) return;

		const { id, kind, text } = writing;

		if (id === undefined) add(kind, writing, text.trim());
		else
			onChange(
				marks.map((mark) =>
					mark.id === id ? { ...mark, text: text.trim() } : mark,
				),
			);
		stopWriting();
	};
	const open = (mark: PlanMark) => {
		const [piece] = markNodes(mark.id);

		if (!piece) return;

		piece.scrollIntoView({ block: 'center' });
		if (mark.kind === 'remove') return;

		const box = piece.getBoundingClientRect();

		setWriting({
			at: pointIn(box.left, box.bottom + 8),
			id: mark.id,
			kind: mark.kind,
			quote: mark.quote,
			spans: mark.spans,
			text: mark.text,
		});
	};

	/** What a right click is about: what is selected, or the block under the pointer. */
	const openMenu = (event: MouseEvent<HTMLElement>) => {
		const page = pageIn(sheet.current);
		const target = event.target as Element;

		// a field keeps the menu of the system, for its text
		if (target.closest('input, textarea')) return event.stopPropagation();
		if (!page) return onMenu(event, []);

		const { clientX: x, clientY: y } = event;
		const at = pointIn(x, y + 4);
		const selected = selectionIn(page);
		const block = blockOf(page, target);
		const range =
			selected && isOver(selected, x, y)
				? selected
				: block && document.createRange();

		if (block && range && range !== selected)
			range.selectNodeContents(block);

		const piece = range && readRange(page, range);
		const mark = target.closest(MARK)?.getAttribute('data-plan-mark');

		if (!piece || piece.spans.length === 0) return onMenu(event, []);

		setPicked(null);
		onMenu(event, [
			...KINDS.map((kind): MenuItem => ({
				id: kind,
				icon: MARK_ICONS[kind],
				label: texts.actions[kind],
				onSelect: () => correct(kind, piece, at),
			})),
			...(block && isHeading(block) && range !== selected
				? ([
						{
							id: 'remove-section',
							icon: MARK_ICONS.remove,
							label: texts.removeSection,
							onSelect: () =>
								add(
									'remove',
									readRange(page, sectionOf(block)),
								),
						},
					] satisfies MenuItem[])
				: []),
			...(mark
				? ([
						{
							id: 'drop',
							icon: MENU_ICONS.clear,
							label: texts.drop,
							onSelect: () => drop(Number(mark)),
						},
					] satisfies MenuItem[])
				: []),
			{ type: 'separator' },
		]);
	};
	/** Offers what can be done with what was just selected. */
	const offer = (event: PointerEvent) => {
		if (event.button !== 0 || float.current?.contains(event.target as Node))
			return;

		// the selection is told once the press is over
		requestAnimationFrame(() => {
			const page = pageIn(sheet.current);
			const range = page && selectionIn(page);
			const piece = range && readRange(page, range);

			if (!piece || piece.spans.length === 0 || writing)
				return setPicked(null);

			const box = range.getBoundingClientRect();
			const top = pointIn(box.left, box.top);

			setPicked({
				...piece,
				at:
					top.y > 48
						? { x: top.x, y: top.y - 44 }
						: pointIn(box.left, box.bottom + 8),
			});
		});
	};
	const onKeyDown = (event: KeyboardEvent) => {
		const { key } = event;

		if (key === 'Escape' && (writing || picked)) {
			event.stopPropagation();
			event.preventDefault();
			if (writing) stopWriting();
			else setPicked(null);
		}
	};
	const correctWithKeys = (event: globalThis.KeyboardEvent) => {
		const kind = KINDS.find((one) => KEYS[one] === event.key.toLowerCase());

		if (
			!picked ||
			!kind ||
			event.ctrlKey ||
			event.altKey ||
			event.metaKey ||
			(event.target as Element).closest('input, textarea')
		)
			return false;

		correct(kind, picked, picked.at);

		return true;
	};
	const latest = useRef(correctWithKeys);

	useEffect(() => {
		latest.current = correctWithKeys;
	});

	// the keys are of the card, whatever of it has the keyboard
	useEffect(() => {
		const card = sheet.current?.closest<HTMLElement>('[data-ask]');
		const press = (event: globalThis.KeyboardEvent) => {
			if (!latest.current(event)) return;

			event.preventDefault();
			event.stopPropagation();
		};

		card?.addEventListener('keydown', press, true);

		return () => card?.removeEventListener('keydown', press, true);
	}, []);

	// what floats stays inside the sheet, and in sight
	useLayoutEffect(() => {
		const element = float.current;
		const at = writing?.at ?? picked?.at;

		if (!element || !at || !sheet.current) return;

		const most = sheet.current.clientWidth - element.offsetWidth - 8;

		element.style.left = `${Math.max(8, Math.min(at.x, most))}px`;
		element.style.top = `${Math.max(8, at.y)}px`;
		element.scrollIntoView({ block: 'nearest' });
	}, [picked?.at, writing?.at]);

	useEffect(() => {
		if (!writing) return;

		// after the menu it came from gave the keyboard back
		const timer = setTimeout(() => {
			const field = float.current?.querySelector('textarea');

			field?.focus({ preventScroll: true });
			field?.select();
		});

		return () => clearTimeout(timer);
		// eslint-disable-next-line react-hooks/exhaustive-deps -- only when it opens
	}, [writing?.at]);

	// the notes at the margin, beside what they are about: again when the page moves them
	useLayoutEffect(() => {
		const element = sheet.current;

		if (!element) return;

		const place = () => {
			// with no notes yet, all the width is for the text
			const isRoomy =
				marks.length > 0 && element.clientWidth >= ROOM;
			const holder = margin.current;

			setWide(isRoomy);
			if (!holder) return;

			const { top } = holder.getBoundingClientRect();
			const notes = [
				...holder.querySelectorAll<HTMLElement>('[data-note]'),
			];
			const tops = stackNotes(
				notes.map((note) => ({
					height: note.offsetHeight,
					top:
						(markNodes(
							Number(note.dataset.note),
						)[0]?.getBoundingClientRect().top ?? top) - top,
				})),
			);
			let foot = 0;

			for (const [index, note] of notes.entries()) {
				note.style.top = `${tops[index]}px`;
				foot = tops[index]! + note.offsetHeight;
			}
			holder.style.minHeight = `${foot}px`;
		};
		const watching = new ResizeObserver(place);

		place();
		watching.observe(element);

		const page = pageIn(element);

		if (page) watching.observe(page);

		return () => watching.disconnect();
		// the slots change every time the page is drawn
	}, [marks, slots, isWide]);

	// the piece of the note under the pointer, and the other way round
	useEffect(() => {
		for (const piece of sheet.current?.querySelectorAll<HTMLElement>(
			MARK,
		) ?? [])
			piece.toggleAttribute(
				'data-lit',
				piece.dataset.planMark === String(lit),
			);
	}, [lit, slots]);

	const noteOf = (mark: PlanMark, isAside: boolean) => (
		<PlanNote
			isAside={isAside}
			isLit={lit === mark.id}
			key={mark.id}
			mark={mark}
			onDrop={() => drop(mark.id)}
			onLight={(isLit) => setLit(isLit ? mark.id : null)}
			onOpen={() => open(mark)}
		/>
	);

	return (
		// what is pressed in it is its text, and there are buttons for it all
		// eslint-disable-next-line jsx-a11y/no-static-element-interactions
		<div
			className={styles.sheet}
			data-wide={isWide || undefined}
			onContextMenu={openMenu}
			onKeyDown={onKeyDown}
			onPointerOver={({ target }) => {
				const mark = (target as Element)
					.closest(MARK)
					?.getAttribute('data-plan-mark');

				if (mark) setLit(Number(mark));
				else if (!(target as Element).closest('[data-note]'))
					setLit(null);
			}}
			onPointerUp={offer}
			ref={sheet}
		>
			<div className={styles.page}>
				<Suspense fallback={<Spinner label={asks.loading} size='sm' />}>
					<PlanText cwd={cwd} text={plan} />
				</Suspense>
			</div>
			{isWide && (
				<aside
					aria-label={texts.notes}
					className={styles.margin}
					ref={margin}
				>
					{ordered.map((mark) => noteOf(mark, true))}
				</aside>
			)}
			{/* with no room at its side, a comment goes under what it is about; what is struck or
			    replaced is read on the text itself */}
			{!isWide &&
				ordered.flatMap((mark) => {
					const slot = slots.get(mark.id);

					return slot
						? [createPortal(noteOf(mark, false), slot, mark.id)]
						: [];
				})}
			{picked && !writing && (
				<div
					aria-label={texts.offered}
					className={styles.quick}
					// pressed, it does not take what is selected away
					onPointerDown={(event) => event.preventDefault()}
					ref={float}
					role='toolbar'
				>
					{KINDS.map((kind) => (
						<Button
							icon={MARK_ICONS[kind]}
							key={kind}
							onClick={() => correct(kind, picked, picked.at)}
							size='sm'
							variant='ghost'
						>
							{texts.kinds[kind]}
							<kbd aria-hidden>{KEYS[kind].toUpperCase()}</kbd>
						</Button>
					))}
				</div>
			)}
			{writing && (
				<div className={styles.writer} data-plan-writer ref={float}>
					<b>
						<Icon name={MARK_ICONS[writing.kind]} size='sm' />
						{texts.asks[writing.kind]}
					</b>
					<Textarea
						aria-label={texts.asks[writing.kind]}
						data-takes-files
						onChange={(event) =>
							setWriting({
								...writing,
								text: event.currentTarget.value,
							})
						}
						onKeyDown={(event) => {
							if (
								event.key !== 'Enter' ||
								event.shiftKey ||
								event.nativeEvent.isComposing
							)
								return;

							event.preventDefault();
							keep();
						}}
						rows={3}
						value={writing.text}
					/>
					<div>
						<Button onClick={stopWriting} size='sm' variant='ghost'>
							{texts.cancel}
						</Button>
						<Button
							disabled={!writing.text.trim()}
							onClick={keep}
							size='sm'
						>
							{texts.keep}
						</Button>
					</div>
				</div>
			)}
		</div>
	);
};
