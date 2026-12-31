import {
	type CSSProperties,
	type ReactNode,
	type Ref,
	useEffect,
	useEffectEvent,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
	type Diff,
	type DiffOptions,
	diffText,
} from '../../diff-engine/diff.model.ts';
import { type BlamePart } from '../../git/git.model.ts';
import { type AuthorCard, type BlameOptions } from '../code/blame.extension.ts';
import { type TextBlame } from '../code/blame.model.ts';
import syntax from '../syntax.module.css';
import {
	type ChosenLines,
	type DiffMode,
	type DiffNote,
	type DiffPlaces,
	DiffView,
} from './diff.view.ts';
import styles from './DiffViewer.module.css';

export { type DiffMode } from './diff.view.ts';

/** What who shows a comparison can ask of it. */
export interface DiffHandle {
	/** Goes to a part that changed, by its place among them. */
	goTo: (index: number) => void;
	/** Folds again what was opened. */
	foldAll: () => void;
	focus: () => void;
	/** Lets go of the lines that were chosen. */
	letGo: () => void;
}

export interface DiffViewerProps {
	mode: DiffMode;
	/** The file after the change. */
	modified: string;
	/** The file before the change. */
	original: string;
	/** The path of the file: it chooses the grammar. */
	path: string;
	labels: {
		/** The name of the comparison, for who cannot see it. */
		diff: string;
		after?: string;
		before?: string;
		editNote?: string;
		/** Said of the map of the changes. */
		map?: string;
		removeNote?: string;
		/** Said in place of the lines that are the same. */
		folded?: (lines: number, kind?: 'removed') => string;
	};
	/** What is said of who wrote the text after; the column is there with it. */
	authors?: Omit<BlameOptions, 'onCard'> | null;
	/** Who wrote it; `null` while it is not known. */
	blame?: TextBlame | null;
	/** The change that is being looked at. */
	current?: number;
	/**
	 * What is typed over the text after, when it is held outside: with it, what is drawn is
	 * always what whoever holds it has.
	 */
	draft?: string | null;
	/** Whether lines that were taken away, with nothing in their place, are folded too. */
	foldsRemoved?: boolean;
	/** Whether the lines that are the same are folded away. */
	hasFolds?: boolean;
	/** Whether the text after can be typed in. */
	isEditable?: boolean;
	/** What was written about some lines. */
	notes?: readonly DiffNote[];
	/** What is not a change. */
	options?: DiffOptions;
	ref?: Ref<DiffHandle>;
	/** Draws the card of the commit that wrote a line. */
	renderAuthor?: (part: BlamePart, close: () => void) => ReactNode;
	/** What can be done with a part that changed, drawn beside it. */
	renderBlock?: (index: number, diff: Diff) => ReactNode;
	/** What can be done with the lines that were chosen, drawn under them. */
	renderChosen?: (lines: ChosenLines, diff: Diff) => ReactNode;
	/** Called with what differs, each time it is worked out. */
	onDiff?: (diff: Diff) => void;
	onEdit?: (text: string) => void;
	onEditNote?: (id: string) => void;
	onPick?: (index: number) => void;
	onRemoveNote?: (id: string) => void;
	onSave?: () => void;
}

const NO_NOTES: readonly DiffNote[] = [];
const AS_IS: DiffOptions = {};

/** How far from what is in sight the parts are still on the page, in pixels. */
const PAGE = 1200;

/** How long after a key what is typed is compared. */
const SETTLE = 120;

const unbroken = (text: string) => text.replaceAll(/\r\n?/gu, '\n');

/** The band between a part of one text and the one across from it. */
const bandOf = (
	[topA, bottomA]: readonly [number, number],
	[topB, bottomB]: readonly [number, number],
	width: number,
) => {
	const half = width / 2;

	return `M0 ${topA} C${half} ${topA} ${half} ${topB} ${width} ${topB} V${bottomB} C${half} ${bottomB} ${half} ${bottomA} 0 ${bottomA} Z`;
};

/** How wide the column between the two texts is. */
const MIDDLE = 44;

/**
 * A change to a file: what it was and what it is, with what differs marked, each line
 * across from the one it was. What can be done with each part is of who shows it.
 *
 * @param props - diff viewer props
 *
 * @returns diff viewer
 */
export const DiffViewer = ({
	authors = null,
	blame = null,
	current,
	draft = null,
	foldsRemoved = false,
	hasFolds = true,
	isEditable = false,
	labels,
	mode,
	modified,
	notes = NO_NOTES,
	onDiff,
	onEdit,
	onEditNote,
	onPick,
	onRemoveNote,
	onSave,
	options = AS_IS,
	original,
	path,
	ref,
	renderAuthor,
	renderBlock,
	renderChosen,
}: DiffViewerProps) => {
	const before = useRef<HTMLDivElement>(null);
	const after = useRef<HTMLDivElement>(null);
	const layer = useRef<HTMLDivElement>(null);
	const over = useRef<HTMLDivElement>(null);
	const sight = useRef<HTMLSpanElement>(null);
	const view = useRef<DiffView>(null);
	const [places, setPlaces] = useState<DiffPlaces>({ blocks: [], height: 1 });
	const [page, setPage] = useState(0);
	const [chosen, setChosen] = useState<
		(ChosenLines & { bottom: number }) | null
	>(null);
	const wanted = unbroken(draft ?? modified);
	// what was typed is in the editor already, and is compared a moment later; what is
	// given is put there, and compared at once
	const [typed, setTyped] = useState<{
		isSettled: boolean;
		text: string;
	} | null>(null);
	const [compared, setCompared] = useState(wanted);
	const [card, setCard] = useState<AuthorCard | null>(null);
	const isTyped = typed?.text === wanted;

	if (typed && !isTyped) setTyped(null);

	const text = isTyped && !typed.isSettled ? compared : wanted;

	if (compared !== text) setCompared(text);

	const { ignoreEmpty, ignoreSpaces } = options;
	const diff = useMemo(
		() =>
			diffText(unbroken(original), text, {
				ignoreEmpty,
				ignoreSpaces,
			}),
		[ignoreEmpty, ignoreSpaces, original, text],
	);
	const settling = useRef<ReturnType<typeof setTimeout>>(undefined);

	const tellDiff = useEffectEvent((found: Diff) => onDiff?.(found));
	const edited = useEffectEvent((now: string) => {
		onEdit?.(now);
		setTyped({ isSettled: false, text: now });
		clearTimeout(settling.current);
		settling.current = setTimeout(
			() =>
				setTyped((held) =>
					held?.text === now ? { isSettled: true, text: now } : held,
				),
			SETTLE,
		);
	});
	const saved = useEffectEvent(() => onSave?.());
	const noteEdited = useEffectEvent((id: string) => onEditNote?.(id));
	const noteRemoved = useEffectEvent((id: string) => onRemoveNote?.(id));
	const scrolled = useEffectEvent((top: number) => {
		for (const element of [layer.current, over.current])
			if (element) element.style.translate = `0 ${-top}px`;

		const scroller = view.current?.views().at(-1)?.scrollDOM;

		if (sight.current && scroller) {
			const { clientHeight, scrollHeight } = scroller;

			sight.current.style.insetBlockStart = `${(top / scrollHeight) * 100}%`;
			sight.current.style.blockSize = `${(clientHeight / scrollHeight) * 100}%`;
		}
		setPage(Math.floor(top / PAGE));
	});
	const make = useEffectEvent(() => {
		const host = after.current;

		if (!host) return null;

		return new DiffView({
			hosts: { a: mode === 'split' ? before.current : null, b: host },
			isEditable,
			mode,
			onChoose: setChosen,
			onEdit: edited,
			onEditNote: noteEdited,
			onPlaces: setPlaces,
			onRemoveNote: noteRemoved,
			onSave: saved,
			onScroll: scrolled,
			path,
			texts: { a: unbroken(original), b: wanted },
			classes: {
				fold: styles.fold,
				foldRemoved: styles.foldRemoved,
				gap: styles.gap,
				letters: styles.letters,
				gone: {
					letters: styles.letters,
					line: {
						added: styles.added,
						changed: styles.changed,
						moved: styles.moved,
						removed: styles.removed,
					},
					number: styles.number,
					root: styles.gone,
				},
				line: {
					added: styles.added,
					changed: styles.changed,
					moved: styles.moved,
					removed: styles.removed,
				},
				note: {
					button: styles.noteButton,
					note: styles.note,
					text: styles.noteText,
				},
			},
			labels: {
				after: labels.after ?? labels.diff,
				before: labels.before ?? labels.diff,
				editNote: labels.editNote ?? '',
				folded: labels.folded ?? String,
				removeNote: labels.removeNote ?? '',
			},
		});
	});

	// another file, or another way of setting it out, is another pair of editors
	useEffect(() => {
		const made = make();

		view.current = made;

		return () => {
			clearTimeout(settling.current);
			view.current = null;
			made?.destroy();
		};
	}, [mode, path]);

	useEffect(() => {
		// what the person typed is there already
		view.current?.setTexts(original, isTyped ? null : wanted);
	}, [isTyped, mode, original, path, wanted]);

	useEffect(() => {
		view.current?.show({ diff, foldsRemoved, hasFolds, notes });
	}, [diff, foldsRemoved, hasFolds, mode, notes, path]);

	useEffect(() => {
		tellDiff(diff);
	}, [diff]);

	useEffect(() => {
		view.current?.showAuthors(
			authors ? { ...authors, onCard: setCard } : null,
		);
		view.current?.setBlame(authors && blame);
	}, [authors, blame, mode, path]);

	useEffect(() => {
		view.current?.setEditable(isEditable);
	}, [isEditable, mode, path]);

	useImperativeHandle(ref, () => ({
		focus: () => view.current?.focus(),
		letGo: () => view.current?.letGo(),
		foldAll: () => view.current?.foldAll(),
		goTo: (index) => {
			const place = places.blocks.find((block) => block.index === index);

			if (place) view.current?.scrollTo(Math.min(place.a[0], place.b[0]));
		},
	}));

	const inSight = places.blocks.filter(
		({ a, b }) =>
			Math.max(a[1], b[1]) >= (page - 1) * PAGE &&
			Math.min(a[0], b[0]) <= (page + 3) * PAGE,
	);
	const isSplit = mode === 'split';

	return (
		<div
			aria-label={labels.diff}
			className={`${styles.diff} ${syntax.syntax}`}
			data-diff-viewer={mode}
			role='group'
		>
			{isSplit && <div className={styles.before} ref={before} />}
			<div className={styles.middle} data-mode={mode}>
				<div className={styles.layer} ref={layer}>
					{isSplit && (
						<svg
							aria-hidden
							className={styles.bands}
							height={places.height}
							width={MIDDLE}
						>
							{inSight.map(({ a, b, index, kind }) => (
								<path
									d={bandOf(a, b, MIDDLE)}
									data-current={
										index === current || undefined
									}
									data-kind={kind}
									key={index}
								/>
							))}
						</svg>
					)}
					{renderBlock &&
						inSight.map(({ a, b, index }) => (
							<div
								className={styles.block}
								data-current={index === current || undefined}
								key={index}
								onPointerDown={() => onPick?.(index)}
								style={{
									insetBlockStart: Math.min(a[0], b[0]),
								}}
							>
								{renderBlock(index, diff)}
							</div>
						))}
				</div>
			</div>
			<div className={styles.after}>
				<div className={styles.host} ref={after} />
			</div>
			<div
				aria-label={labels.map}
				className={styles.map}
				onPointerDown={(event) => {
					const { height, top } =
						event.currentTarget.getBoundingClientRect();

					view.current?.scrollTo(
						((event.clientY - top) / height) * places.height,
					);
				}}
				role='presentation'
			>
				<span className={styles.sight} ref={sight} />
				{places.blocks.map(({ a, b, index, kind }) => {
					const top = Math.min(a[0], b[0]);
					const bottom = Math.max(a[1], b[1]);

					return (
						<span
							className={styles.mark}
							data-kind={kind}
							key={index}
							style={{
								blockSize: `${((bottom - top) / places.height) * 100}%`,
								insetBlockStart: `${(top / places.height) * 100}%`,
							}}
						/>
					);
				})}
			</div>
			{card &&
				renderAuthor &&
				createPortal(renderAuthor(card.part, card.close), card.host)}
			<div className={styles.over}>
				<div className={styles.layer} ref={over}>
					{chosen && renderChosen && (
						<div
							className={styles.chosen}
							style={{
								insetBlockStart: chosen.bottom,
							}}
						>
							{renderChosen(chosen, diff)}
						</div>
					)}
				</div>
			</div>
		</div>
	);
};
