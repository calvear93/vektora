import { SegmentedControl } from '#libs/ui-core';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { type PdfDocument } from './pdf.library.ts';
import styles from './PdfSide.module.css';

/** The room each small page takes, in pixels, and how wide it is drawn. */
const ROW = 184;
const WIDTH = 104;

/** How many are drawn past each edge. */
const SPARE = 2;

/** A place the document names, as its index gives it. */
export interface OutlineItem {
	dest: unknown;
	items: OutlineItem[];
	title: string;
	url?: string | null;
}

export interface PdfSideProps {
	document: PdfDocument;
	outline: readonly OutlineItem[];
	/** The page on show, from 0. */
	page: number;
	/** Goes to a page, from 0. */
	onGo: (page: number) => void;
	onLink: (link: { dest?: unknown; url?: string }) => void;
}

/** A page, small. */
const Thumb = ({
	document,
	number,
}: {
	document: PdfDocument;
	number: number;
}) => {
	const place = useRef<HTMLSpanElement>(null);

	useEffect(() => {
		let isCurrent = true;
		let stop = () => {};

		const draw = async () => {
			const page = await document.getPage(number);
			const own = page.getViewport({ scale: 1 });
			const viewport = page.getViewport({
				scale: Math.min(WIDTH / own.width, (ROW - 44) / own.height),
			});
			const canvas = globalThis.document.createElement('canvas');
			const sharpness = Math.min(window.devicePixelRatio || 1, 2);

			if (!isCurrent) return;

			canvas.width = Math.max(1, viewport.width * sharpness);
			canvas.height = Math.max(1, viewport.height * sharpness);
			canvas.style.width = `${viewport.width}px`;

			const drawing = page.render({
				canvas,
				viewport,
				transform: [sharpness, 0, 0, sharpness, 0, 0],
			});

			stop = () => drawing.cancel();
			await drawing.promise;
			if (isCurrent) place.current?.replaceChildren(canvas);
		};

		draw().catch(() => undefined);

		return () => {
			isCurrent = false;
			stop();
		};
	}, [document, number]);

	return <span aria-hidden className={styles.sheet} ref={place} />;
};

/** The places the document names, one inside the other. */
const Outline = ({
	items,
	onLink,
}: {
	items: readonly OutlineItem[];
	onLink: PdfSideProps['onLink'];
}) => (
	<ul className={styles.outline}>
		{items.map((item, index) => (
			// two of them may have one name
			<li key={index}>
				<button
					onClick={() =>
						onLink({
							dest: item.dest,
							url: item.url ?? undefined,
						})
					}
					title={item.title}
					type='button'
				>
					{item.title}
				</button>
				{item.items.length > 0 && (
					<Outline items={item.items} onLink={onLink} />
				)}
			</li>
		))}
	</ul>
);

/** The pages, small: only the ones in sight are drawn. */
const Thumbs = ({ document, onGo, page }: PdfSideProps) => {
	const texts = useAppTexts().viewers.pdf;
	const scroller = useRef<HTMLDivElement>(null);
	const [top, setTop] = useState(0);
	const [height, setHeight] = useState(800);
	const first = Math.max(0, Math.floor(top / ROW) - SPARE);
	const last = Math.min(
		document.numPages,
		Math.ceil((top + height) / ROW) + SPARE,
	);

	useEffect(() => {
		const element = scroller.current;

		if (!element) return;

		const observer = new ResizeObserver(() =>
			setHeight(element.clientHeight),
		);

		observer.observe(element);

		return () => observer.disconnect();
	}, []);

	// the page on show stays in sight, unless the person is looking at the others
	const reveal = useEffectEvent(() => {
		const element = scroller.current;

		if (!element || element.matches(':hover')) return;

		const at = page * ROW;

		if (at < element.scrollTop) element.scrollTop = at;
		else if (at + ROW > element.scrollTop + element.clientHeight)
			element.scrollTop = at + ROW - element.clientHeight;
	});

	useEffect(() => reveal(), [page]);

	return (
		<div
			className={styles.scroller}
			onScroll={({ currentTarget }) => setTop(currentTarget.scrollTop)}
			ref={scroller}
		>
			<div style={{ blockSize: document.numPages * ROW }}>
				{Array.from({ length: last - first }, (_, index) => (
					<button
						aria-current={first + index === page || undefined}
						aria-label={texts.pageOf(first + index + 1)}
						className={styles.thumb}
						key={first + index}
						onClick={() => onGo(first + index)}
						style={{
							blockSize: ROW,
							insetBlockStart: (first + index) * ROW,
						}}
						type='button'
					>
						<Thumb document={document} number={first + index + 1} />
						{first + index + 1}
					</button>
				))}
			</div>
		</div>
	);
};

/**
 * What is beside a document: its pages, small, or its index when it has one.
 *
 * @param props - pdf side props
 *
 * @returns pdf side
 */
export const PdfSide = (props: PdfSideProps) => {
	const texts = useAppTexts().viewers.pdf;
	const { onLink, outline } = props;
	const [shown, setShown] = useState<'contents' | 'pages'>('pages');
	const hasOutline = outline.length > 0;

	return (
		<aside aria-label={texts.side} className={styles.side}>
			{hasOutline && (
				<div className={styles.head}>
					<SegmentedControl
						aria-label={texts.side}
						onValueChange={setShown}
						options={[
							{ label: texts.pages, value: 'pages' },
							{ label: texts.contents, value: 'contents' },
						]}
						size='sm'
						value={shown}
					/>
				</div>
			)}
			{hasOutline && shown === 'contents' ? (
				<div className={styles.scroller}>
					<Outline items={outline} onLink={onLink} />
				</div>
			) : (
				<Thumbs {...props} />
			)}
		</aside>
	);
};
