import { type CSSProperties, useEffect, useEffectEvent, useRef } from 'react';
import {
	type PageText,
	type PdfMatch,
	piecesOf,
	readPage,
	type TextPiece,
} from './pdf-find.model.ts';
import { loadPdf, OWN_SIZE, type PdfDocument } from './pdf.library.ts';
import styles from './PdfView.module.css';

/** The most points a page is drawn with: past them, closer adds nothing but memory. */
const MOST_POINTS = 24_000_000;

/** The names the matches are painted by, in the styles. */
const FOUND = 'pdf-found';
const CURRENT = 'pdf-current';

export interface PdfPageProps {
	/** What of it is pointed out: the match gone to. */
	current: PdfMatch | undefined;
	document: PdfDocument;
	height: number;
	/** What was found in it. */
	matches: readonly PdfMatch[];
	/** The page, from 1. */
	number: number;
	label: string;
	scale: number;
	top: number;
	width: number;
	/** Called once the match gone to is painted, with where it is. */
	onFound: (place: Range) => void;
	/** Follows a link: to another place of the document, or out of it. */
	onLink: (link: { dest?: unknown; url?: string }) => void;
}

/** The set of places painted with a name: one for the whole app, as the browser has it. */
const painted = (name: string) => {
	const held = CSS.highlights.get(name);

	if (held) return held;

	const made = new Highlight();

	CSS.highlights.set(name, made);

	return made;
};

/**
 * A page of a document: as it is drawn, with its text over it, to be chosen and found,
 * and its links. While it is drawn again at another size, the one before stays.
 *
 * @param props - pdf page props
 *
 * @returns pdf page
 */
export const PdfPage = ({
	current,
	document,
	height,
	label,
	matches,
	number,
	onFound,
	onLink,
	scale,
	top,
	width,
}: PdfPageProps) => {
	const sheet = useRef<HTMLDivElement>(null);
	const text = useRef<HTMLDivElement>(null);
	const links = useRef<HTMLDivElement>(null);
	const written = useRef<{ divs: HTMLElement[]; held: PageText }>(undefined);
	const ranges = useRef<Range[]>([]);
	/** The match that was taken to sight already: from then on the person moves. */
	const told = useRef<PdfMatch>(undefined);
	const found = useEffectEvent(onFound);

	const clear = () => {
		for (const range of ranges.current) {
			painted(FOUND).delete(range);
			painted(CURRENT).delete(range);
		}
		ranges.current = [];
	};

	/** Paints what was found over the text of the page, once it is there. */
	const paint = useEffectEvent(() => {
		clear();
		if (!written.current) return;

		const { divs, held } = written.current;
		const lengths = divs.map((div) => div.textContent.length);

		for (const match of matches)
			for (const { from, index, to } of piecesOf(held, match, lengths)) {
				const node = divs[index].firstChild;

				if (!node) continue;

				const range = new Range();

				range.setStart(node, from);
				range.setEnd(node, to);
				ranges.current.push(range);
				painted(match === current ? CURRENT : FOUND).add(range);
				if (match === current && told.current !== match) {
					told.current = match;
					found(range);
				}
			}
	});
	const follow = useEffectEvent(onLink);

	useEffect(() => {
		let isCurrent = true;
		let stop = () => {};

		const draw = async () => {
			const [{ TextLayer }, page] = await Promise.all([
				loadPdf(),
				document.getPage(number),
			]);

			if (!isCurrent) return;

			const viewport = page.getViewport({ scale: scale * OWN_SIZE });
			const canvas = globalThis.document.createElement('canvas');
			const sharpness = Math.min(
				window.devicePixelRatio || 1,
				Math.sqrt(MOST_POINTS / (viewport.width * viewport.height)),
			);

			canvas.width = Math.max(1, Math.floor(viewport.width * sharpness));
			canvas.height = Math.max(
				1,
				Math.floor(viewport.height * sharpness),
			);

			const drawing = page.render({
				canvas,
				viewport,
				transform: [sharpness, 0, 0, sharpness, 0, 0],
			});

			stop = () => drawing.cancel();
			await drawing.promise;
			if (!isCurrent) return;

			sheet.current?.replaceChildren(canvas);

			const content = await page.getTextContent();
			const place = text.current;

			if (!isCurrent || !place) return;

			const layer = new TextLayer({
				container: place,
				textContentSource: content,
				viewport,
			});

			stop = () => layer.cancel();
			place.replaceChildren();
			await layer.render();
			if (!isCurrent) return;

			written.current = {
				divs: [...layer.textDivs],
				held: readPage(
					content.items.filter(
						(item): item is TextPiece & typeof item =>
							'str' in item,
					),
				),
			};
			paint();

			const notes = (await page.getAnnotations()) as {
				dest?: unknown;
				rect: number[];
				subtype: string;
				url?: string;
			}[];

			if (!isCurrent) return;

			links.current?.replaceChildren(
				...notes.flatMap(({ dest, rect, subtype, url }) => {
					if (subtype !== 'Link' || !(dest || url)) return [];

					const [x1, y1] = viewport.convertToViewportPoint(
						rect[0],
						rect[1],
					);
					const [x2, y2] = viewport.convertToViewportPoint(
						rect[2],
						rect[3],
					);
					const link = globalThis.document.createElement('a');

					link.href = url ?? '#';
					link.title = url ?? '';
					Object.assign(link.style, {
						height: `${Math.abs(y2 - y1)}px`,
						left: `${Math.min(x1, x2)}px`,
						top: `${Math.min(y1, y2)}px`,
						width: `${Math.abs(x2 - x1)}px`,
					});
					// the middle button too: a link opens no window of its own
					for (const press of ['click', 'auxclick'])
						link.addEventListener(press, (event) => {
							event.preventDefault();
							if ((event as MouseEvent).button !== 2)
								follow({ dest, url });
						});

					return [link];
				}),
			);
		};

		// a drawing that is called off, or a page that cannot be drawn, stays blank
		draw().catch(() => undefined);

		return () => {
			isCurrent = false;
			stop();
		};
	}, [document, number, scale]);

	useEffect(() => {
		if (!current) told.current = undefined;
		paint();
	}, [matches, current]);

	// what is painted is of the browser, not of the page: it goes with it
	useEffect(() => clear, []);

	return (
		<div
			aria-label={label}
			className={styles.page}
			data-page={number}
			role='region'
			style={
				{
					'--total-scale-factor': scale * OWN_SIZE,
					blockSize: height,
					inlineSize: width,
					insetBlockStart: top,
				} as CSSProperties
			}
		>
			<div aria-hidden className={styles.sheet} ref={sheet} />
			<div className={styles.text} ref={text} />
			<div className={styles.links} ref={links} />
		</div>
	);
};
