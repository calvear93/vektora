import {
	type CSSProperties,
	type ReactNode,
	type Ref,
	useEffect,
	useEffectEvent,
	useImperativeHandle,
	useRef,
	useState,
} from 'react';
import { type Merge } from '../../diff-engine/merge.model.ts';
import syntax from '../syntax.module.css';
import { type RegionPlace } from './merge-layout.model.ts';
import { type Result, type Settling } from './merge-result.model.ts';
import {
	type ChosenOfSide,
	type MergeNow,
	type MergeSide,
	MergeView,
} from './merge.view.ts';
import styles from './MergeViewer.module.css';

export { type ChosenOfSide, type MergeSide } from './merge.view.ts';

/** What who shows a merge can ask of it. */
export interface MergeHandle {
	goTo: (index: number) => void;
	/** The lines a conflict has in the result now. */
	linesOf: (index: number) => string[];
	redo: () => void;
	settle: (settlings: readonly Settling[]) => void;
	undo: () => void;
}

export interface MergeViewerProps {
	/** Whether the sides are beside the result; without them, each is in its conflict. */
	hasSides: boolean;
	/** How many lines are left over a conflict for what is said of it. */
	headOf: (index: number, result: Result) => number;
	labels: {
		ours: string;
		result: string;
		theirs: string;
		folded: (lines: number) => string;
	};
	merge: Merge;
	path: string;
	/** What is said of a conflict, and what can be done with it. */
	renderHead: (index: number) => ReactNode;
	/** What the result says to begin with. */
	start: { lines: readonly string[]; result: Result };
	current?: number;
	hasFolds?: boolean;
	ref?: Ref<MergeHandle>;
	/** What takes one side for a conflict, drawn between it and the result. */
	renderArrow?: (index: number, side: MergeSide) => ReactNode;
	/** What can be done with lines chosen in a side. */
	renderChosen?: (lines: ChosenOfSide) => ReactNode;
	/** Called with the result each time it changes. */
	onChange?: (lines: string[], result: Result) => void;
	onPick?: (index: number) => void;
}

const MIDDLE = 34;

/** How far from what is in sight the parts are still on the page, in pixels. */
const PAGE = 1200;

interface BandsProps {
	/** The heights of a part in the text at the left, and in the one at the right. */
	from: MergeSide | 'result';
	height: number;
	lineHeight: number;
	places: readonly RegionPlace[];
	to: MergeSide | 'result';
}

/** The bands that go from a part of a text to the same one in the next. */
const Bands = ({ from, height, lineHeight, places, to }: BandsProps) => (
	<svg aria-hidden className={styles.bands} height={height} width={MIDDLE}>
		{places.map((place) => {
			const top = place.top * lineHeight;
			const left = top + place[from] * lineHeight;
			const right = top + place[to] * lineHeight;
			const half = MIDDLE / 2;

			return place[from] + place[to] === 0 ? null : (
				<path
					d={`M0 ${top} H${MIDDLE} V${right} C${half} ${right} ${half} ${left} 0 ${left} Z`}
					data-kind={place.kind}
					key={place.index}
				/>
			);
		})}
	</svg>
);

/**
 * A merge: what each side says of a file, and the result between them. What is decided
 * of each conflict, and what is said of it, is of who shows it.
 *
 * @param props - merge viewer props
 *
 * @returns merge viewer
 */
export const MergeViewer = ({
	current,
	hasFolds = true,
	hasSides,
	headOf,
	labels,
	merge,
	onChange,
	onPick,
	path,
	ref,
	renderArrow,
	renderChosen,
	renderHead,
	start,
}: MergeViewerProps) => {
	const ours = useRef<HTMLDivElement>(null);
	const result = useRef<HTMLDivElement>(null);
	const theirs = useRef<HTMLDivElement>(null);
	const root = useRef<HTMLDivElement>(null);
	const view = useRef<MergeView>(null);
	const last = useRef(start);
	const [now, setNow] = useState<MergeNow | null>(null);
	const [page, setPage] = useState(0);
	const [chosen, setChosen] = useState<ChosenOfSide | null>(null);

	const tell = useEffectEvent((next: MergeNow) => {
		last.current = { lines: next.lines, result: next.result };
		setNow(next);
		onChange?.(next.lines, next.result);
	});
	const scrolled = useEffectEvent((top: number) => {
		root.current?.style.setProperty('--merge-top', `${-top}px`);
		setPage(Math.floor(top / PAGE));
	});
	const make = useEffectEvent(() => {
		if (!result.current) return null;

		return new MergeView({
			host: result.current,
			labels,
			merge,
			onChoose: setChosen,
			onNow: tell,
			onScroll: scrolled,
			path,
			start: last.current,
			classes: {
				fold: styles.fold,
				gap: styles.gap,
				head: styles.room,
				letters: styles.letters,
				line: {
					auto: styles.auto,
					conflict: styles.conflict,
					settled: styles.settled,
				},
			},
		});
	});

	useEffect(() => {
		const made = make();

		view.current = made;

		return () => {
			view.current = null;
			made?.destroy();
		};
	}, [merge, path]);

	useEffect(() => {
		view.current?.setSides({
			ours: hasSides ? ours.current : null,
			theirs: hasSides ? theirs.current : null,
		});
	}, [hasSides, merge, path]);

	useEffect(() => {
		view.current?.show({ hasFolds, headOf });
	}, [hasFolds, hasSides, headOf, merge, path]);

	const lineHeight = now?.lineHeight ?? 0;
	const places = now?.layout.places ?? [];
	const topOf = ({ head, top }: RegionPlace) => (top - head) * lineHeight;

	useImperativeHandle(ref, () => ({
		linesOf: (index) => view.current?.linesOf(index) ?? [],
		redo: () => view.current?.redo(),
		settle: (settlings) => view.current?.settle(settlings),
		undo: () => view.current?.undo(),
		goTo: (index) => {
			const place = places.find((one) => one.index === index);

			if (place) view.current?.scrollTo(topOf(place));
		},
	}));

	const height = (now?.layout.height ?? 0) * lineHeight;
	const inSight = places.filter((place) => {
		const top = topOf(place);
		const tall =
			place.head + Math.max(place.ours, place.result, place.theirs);

		return (
			top + tall * lineHeight >= (page - 1) * PAGE &&
			top <= (page + 3) * PAGE
		);
	});
	const conflicts = inSight.filter(({ head }) => head > 0);
	const middle = (
		side: MergeSide,
		from: MergeSide | 'result',
		to: MergeSide | 'result',
	) => (
		<div className={styles.middle}>
			<div className={styles.layer}>
				<Bands
					from={from}
					height={height}
					lineHeight={lineHeight}
					places={inSight}
					to={to}
				/>
				{renderArrow &&
					conflicts.map((place) => (
						<div
							className={styles.arrow}
							key={place.index}
							style={{
								blockSize: place.head * lineHeight,
								insetBlockStart: topOf(place),
							}}
						>
							{renderArrow(place.index, side)}
						</div>
					))}
			</div>
		</div>
	);

	return (
		<div
			className={`${styles.merge} ${syntax.syntax}`}
			data-merge-viewer
			ref={root}
		>
			{hasSides && (
				<>
					<div className={styles.side} ref={ours} />
					{middle('ours', 'ours', 'result')}
				</>
			)}
			<div className={styles.result}>
				<div className={styles.host} ref={result} />
				<div className={styles.over}>
					<div className={styles.layer}>
						{conflicts.map((place) => (
							<div
								className={styles.head}
								data-current={
									place.index === current || undefined
								}
								data-kind={place.kind}
								key={place.index}
								onPointerDown={() => onPick?.(place.index)}
								style={{
									blockSize: place.head * lineHeight,
									insetBlockStart: topOf(place),
								}}
							>
								{renderHead(place.index)}
							</div>
						))}
					</div>
				</div>
			</div>
			{hasSides && (
				<>
					{middle('theirs', 'result', 'theirs')}
					<div className={styles.side} ref={theirs} />
				</>
			)}
			{chosen && renderChosen && (
				<div className={styles.chosen} data-side={chosen.side}>
					{renderChosen(chosen)}
				</div>
			)}
		</div>
	);
};
