import { openLink } from '../../browser/browser.store.ts';
import { keepView, keptView } from '../kept-view.ts';
import { Button, Input, PasswordInput, Spinner, Tooltip } from '#libs/ui-core';
import { useAtom } from 'jotai';
import {
	type KeyboardEvent,
	useDeferredValue,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { useAppTexts } from '../../../i18n/texts.hook.ts';
import { ipc } from '../../../ipc/ipc.ts';
import { BarTools } from '../shell/BarTools.tsx';
import { SheetPill } from '../shell/SheetPill.tsx';
import { type Size, ZOOM_STEP } from '../shell/view.model.ts';
import { ViewerNote } from '../shell/ViewerNote.tsx';
import {
	findIn,
	type PageText,
	type PdfMatch,
	readPage,
	type TextPiece,
} from './pdf-find.model.ts';
import { pageAt, pageTops, pdfScale } from './pdf-pages.model.ts';
import { openPdf, OWN_SIZE, type PdfDocument } from './pdf.library.ts';
import { pdfLookAtom } from './pdf.store.ts';
import { PdfPage } from './PdfPage.tsx';
import { type OutlineItem, PdfSide } from './PdfSide.tsx';
import styles from './PdfView.module.css';

export interface PdfViewProps {
	/** The file, as a `data:` address. */
	src: string;
	labels: {
		/** The name of the document, for who cannot see it. */
		document: string;
	};
	/**
	 * A name it is kept under (its pane and its file): the next one with that name
	 * opens on the page, at the size and with the search this one was left with.
	 */
	keepAs?: string;
}

/** How a document was left. */
interface KeptPdf {
	anchor: { page: number; part: number };
	fit: number | 'page' | 'width';
	query: string;
}

/** What is known of a document once it is open. */
interface Opened {
	document: PdfDocument;
	outline: OutlineItem[];
	/** The size of each page, as large as it is. */
	sizes: Size[];
}

const NO_MATCHES: PdfMatch[] = [];

const sizeOf = async (document: PdfDocument, number: number): Promise<Size> => {
	const { height, width } = (await document.getPage(number)).getViewport({
		scale: OWN_SIZE,
	});

	return { height, width };
};

/** The document that is open: its pages one under the other, and what goes through them. */
const OpenPdf = ({
	keepAs,
	labels,
	opened: { document, outline, sizes },
}: {
	keepAs?: string;
	labels: PdfViewProps['labels'];
	opened: Opened;
}) => {
	const texts = useAppTexts().viewers.pdf;
	const [look, setLook] = useAtom(pdfLookAtom);
	const scroller = useRef<HTMLDivElement>(null);
	const field = useRef<HTMLInputElement>(null);
	const [pane, setPane] = useState<Size>({ height: 0, width: 0 });
	const [top, setTop] = useState(0);
	const [kept] = useState(() => keptView<KeptPdf>(keepAs));
	const [fit, setFit] = useState<KeptPdf['fit']>(kept?.fit ?? 'width');
	const [typedPage, setTypedPage] = useState<string>();
	/** Where the document was before its scale changed: it stays there. */
	const anchor = useRef(kept?.anchor ?? { page: 0, part: 0 });
	const held = useRef(new Map<number, PageText>());
	const [query, setQuery] = useState(kept?.query ?? '');
	const sought = useDeferredValue(query);
	const [found, setFound] = useState<{ matches: PdfMatch[]; of: string }>({
		matches: NO_MATCHES,
		of: '',
	});
	const [chosen, setChosen] = useState(0);

	const widest = useMemo(
		() => ({
			height: Math.max(...sizes.map(({ height }) => height)),
			width: Math.max(...sizes.map(({ width }) => width)),
		}),
		[sizes],
	);
	const scale = pdfScale(fit, pane, widest);
	const tops = useMemo(() => pageTops(sizes, scale), [scale, sizes]);
	// the page that takes the upper part of the pane is the one being read
	const page = pageAt(tops, top + pane.height / 3);
	const first = Math.max(0, pageAt(tops, top - pane.height / 2));
	const last = pageAt(tops, top + pane.height * 1.5);
	const matches = found.of === sought ? found.matches : NO_MATCHES;
	const current = matches.at(chosen);

	useLayoutEffect(() => {
		const element = scroller.current;

		if (!element) return;

		const observer = new ResizeObserver(() =>
			setPane({
				height: element.clientHeight,
				width: element.clientWidth,
			}),
		);

		observer.observe(element);

		return () => observer.disconnect();
	}, []);

	const goTo = (at: number, part = 0) => {
		const index = Math.min(Math.max(at, 0), sizes.length - 1);

		scroller.current?.scrollTo({
			top: tops[index] - 8 + part * sizes[index].height * scale,
		});
	};

	// another size of the pages, and the same place of the document
	const stay = useEffectEvent(() => {
		const { page: index, part } = anchor.current;
		const element = scroller.current;

		if (!element) return;

		// at its very start, with the room over its first page
		element.scrollTop =
			index === 0 && part <= 0
				? 0
				: tops[index] + part * sizes[index].height * scale;
		// told at once: the scroll says it later, and another page would be shown till then
		setTop(element.scrollTop);
	});

	useLayoutEffect(() => stay(), [scale]);

	const onScroll = (element: HTMLElement) => {
		const at = element.scrollTop;
		const index = pageAt(tops, at);

		anchor.current = {
			page: index,
			part: (at - tops[index]) / (sizes[index].height * scale),
		};
		setTop(at);
	};

	// `top` is what moves the place it is at
	useEffect(() => {
		keepView(keepAs, {
			anchor: anchor.current,
			fit,
			query,
		} satisfies KeptPdf);
	}, [fit, keepAs, query, top]);

	const zoom = (step: number) =>
		setFit(Math.min(6, Math.max(0.1, scale * ZOOM_STEP ** step)));

	const onWheel = useEffectEvent((event: WheelEvent) => {
		if (!event.ctrlKey && !event.metaKey) return;

		event.preventDefault();
		event.stopPropagation();
		zoom(-event.deltaY / 120);
	});

	// React listens to the wheel passively, and a passive listener cannot keep the page still
	useEffect(() => {
		const element = scroller.current;
		const listener = (event: WheelEvent) => onWheel(event);

		element?.addEventListener('wheel', listener, { passive: false });

		return () => element?.removeEventListener('wheel', listener);
	}, []);

	/** Goes where a link leads: a place of the document, or a page of the web. */
	const follow = async ({ dest, url }: { dest?: unknown; url?: string }) => {
		if (url && /^(?:https?|mailto):/iu.test(url))
			return openLink(url);

		try {
			const place =
				typeof dest === 'string'
					? await document.getDestination(dest)
					: (dest as unknown[] | null);
			const [target, kind, , y] = (place ?? []) as [
				unknown,
				{ name: string } | undefined,
				unknown,
				unknown,
			];

			if (target === undefined) return;

			const index =
				typeof target === 'number'
					? target
					: await document.getPageIndex(
							target as { gen: number; num: number },
						);
			const height = sizes[index].height / OWN_SIZE;

			goTo(
				index,
				kind?.name === 'XYZ' && typeof y === 'number'
					? Math.min(Math.max((height - y) / height, 0), 1)
					: 0,
			);
		} catch {
			// it names a place that is not there
		}
	};

	/** Takes a match to sight, unless it is there. */
	const reveal = (place: Range) => {
		const element = scroller.current;

		if (!element) return;

		const box = place.getBoundingClientRect();
		const own = element.getBoundingClientRect();

		// under it is the zoom, over the page
		if (box.top < own.top + 24 || box.bottom > own.bottom - 80)
			element.scrollTop += box.top - own.top - own.height / 3;
		if (box.left < own.left || box.right > own.right)
			element.scrollLeft += box.left - own.left - own.width / 3;
	};

	/** Goes to a match. */
	const goToMatch = (index: number, among = matches) => {
		const match = among.at(index);

		if (!match) return;

		setChosen(index);

		// where in the page it is, the page says once it is drawn
		if (match.page < first || match.page > last) goTo(match.page);
	};
	const step = (by: -1 | 1) =>
		goToMatch((chosen + by + matches.length) % (matches.length || 1));

	const goToFound = useEffectEvent(goToMatch);
	const pageNow = useEffectEvent(() => page);
	const hasMatches = matches.length > 0;

	// what is looked for is looked for page by page: the first ones do not wait for the last
	useEffect(() => {
		let isCurrent = true;

		if (!sought.trim()) return;

		const look = async () => {
			const all: PdfMatch[] = [];
			const start = pageNow();
			let isGone = false;

			for (let index = 0; index < sizes.length && isCurrent; index++) {
				let text = held.current.get(index);

				if (!text) {
					const content = await (
						await document.getPage(index + 1)
					).getTextContent();

					text = readPage(
						content.items.filter(
							(item): item is TextPiece & typeof item =>
								'str' in item,
						),
					);
					held.current.set(index, text);
				}

				const here = findIn(index, text, sought);

				all.push(...here);
				if (isCurrent && (index % 20 === 0 || all.length > 0))
					setFound({ matches: [...all], of: sought });
				// the first one from the page on show is gone to by itself
				if (isCurrent && !isGone && here.length > 0 && index >= start) {
					isGone = true;
					goToFound(all.length - here.length, all);
				}
			}
			if (isCurrent && !isGone) goToFound(0, all);
		};

		look().catch(() => undefined);

		return () => {
			isCurrent = false;
		};
	}, [document, sizes.length, sought]);

	const onKeyDown = (event: KeyboardEvent) => {
		if (event.altKey) return;

		if (event.ctrlKey || event.metaKey) {
			if (event.key.toLowerCase() !== 'f') return;

			field.current?.focus();
			field.current?.select();
		} else if ((event.target as Element).closest('input')) return;
		else if (event.key === '+' || event.key === '=') zoom(1);
		else if (event.key === '-') zoom(-1);
		else if (event.key === '0') setFit('page');
		else return;

		event.preventDefault();
	};

	return (
		// the keys of the reader work wherever the keyboard is in it
		// eslint-disable-next-line jsx-a11y/no-static-element-interactions
		<div
			className={styles.view}
			data-dark={look.isDark || undefined}
			data-own-zoom
			data-pdf-viewer
			onKeyDown={onKeyDown}
		>
			<BarTools>
				<Tooltip content={texts.side} describes={false}>
					<Button
						aria-pressed={look.hasSide}
						icon='panel-left'
						iconOnly
						onClick={() =>
							setLook({ ...look, hasSide: !look.hasSide })
						}
						size='sm'
						variant='ghost'
					>
						{texts.side}
					</Button>
				</Tooltip>
				<Tooltip content={texts.darkPages} describes={false}>
					<Button
						aria-pressed={look.isDark}
						className={styles.darken}
						icon='moon'
						iconOnly
						onClick={() =>
							setLook({ ...look, isDark: !look.isDark })
						}
						size='sm'
						variant='ghost'
					>
						{texts.darkPages}
					</Button>
				</Tooltip>
				<Input
					aria-label={texts.find}
					className={styles.find}
					onChange={(event) => {
						setQuery(event.target.value);
						setChosen(0);
					}}
					onKeyDown={(event) => {
						if (event.key === 'Enter') {
							event.preventDefault();
							step(event.shiftKey ? -1 : 1);
						}
						if (event.key === 'Escape') {
							setQuery('');
							scroller.current?.focus();
						}
					}}
					placeholder={texts.find}
					ref={field}
					size='sm'
					type='search'
					value={query}
				/>
				{sought.trim() && (
					<>
						<span aria-live='polite' className={styles.count}>
							{texts.matches(chosen + 1, matches.length)}
						</span>
						<Button
							disabled={!hasMatches}
							icon='chevron-up'
							iconOnly
							onClick={() => step(-1)}
							size='sm'
							variant='ghost'
						>
							{texts.findPrevious}
						</Button>
						<Button
							disabled={!hasMatches}
							icon='chevron-down'
							iconOnly
							onClick={() => step(1)}
							size='sm'
							variant='ghost'
						>
							{texts.findNext}
						</Button>
					</>
				)}
			</BarTools>
			{look.hasSide && (
				<PdfSide
					document={document}
					onGo={goTo}
					onLink={(link) => void follow(link)}
					outline={outline}
					page={page}
				/>
			)}
			<div className={styles.main}>
				<div
					aria-label={labels.document}
					className={styles.scroller}
					onScroll={({ currentTarget }) => onScroll(currentTarget)}
					ref={scroller}
					role='document'
					// the arrows scroll it
					// eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
					tabIndex={0}
				>
					<div
						className={styles.pages}
						style={{
							blockSize: tops.at(-1),
							minInlineSize: widest.width * scale + 32,
						}}
					>
						{sizes.slice(first, last + 1).map((size, index) => (
							<PdfPage
								current={
									current?.page === first + index
										? current
										: undefined
								}
								document={document}
								height={Math.floor(size.height * scale)}
								key={first + index}
								label={texts.pageOf(first + index + 1)}
								matches={
									matches.length > 0
										? matches.filter(
												(match) =>
													match.page ===
													first + index,
											)
										: NO_MATCHES
								}
								number={first + index + 1}
								onFound={reveal}
								onLink={(link) => void follow(link)}
								scale={scale}
								top={tops[first + index]}
								width={Math.floor(size.width * scale)}
							/>
						))}
					</div>
				</div>
				<SheetPill
					isWhole={fit === 'page'}
					onFit={() => setFit(fit === 'page' ? 'width' : 'page')}
					onOwnSize={() => setFit(1)}
					onZoom={zoom}
					scale={scale}
				>
					<Button
						disabled={page === 0}
						icon='chevron-up'
						iconOnly
						onClick={() => goTo(page - 1)}
						size='sm'
						variant='ghost'
					>
						{texts.previousPage}
					</Button>
					<input
						aria-label={texts.page}
						className={styles.number}
						inputMode='numeric'
						onBlur={() => setTypedPage(undefined)}
						onChange={(event) => setTypedPage(event.target.value)}
						onFocus={(event) => event.target.select()}
						onKeyDown={(event) => {
							if (event.key !== 'Enter') return;

							const wanted = Number(typedPage ?? page + 1);

							if (Number.isInteger(wanted)) goTo(wanted - 1);
							event.currentTarget.blur();
						}}
						style={{
							inlineSize: `${String(sizes.length).length + 2}ch`,
						}}
						value={typedPage ?? page + 1}
					/>
					<span className={styles.of}>{texts.of(sizes.length)}</span>
					<Button
						disabled={page === sizes.length - 1}
						icon='chevron-down'
						iconOnly
						onClick={() => goTo(page + 1)}
						size='sm'
						variant='ghost'
					>
						{texts.nextPage}
					</Button>
				</SheetPill>
			</div>
		</div>
	);
};

/**
 * A PDF: its pages one under the other, small beside them, with its index, what is
 * looked for in it, and its links. It is read here, and nothing of it leaves this machine
 * or runs.
 *
 * @param props - pdf view props
 *
 * @returns pdf view
 */
export const PdfView = ({ keepAs, labels, src }: PdfViewProps) => {
	const all = useAppTexts().viewers;
	const texts = all.pdf;
	const [opened, setOpened] = useState<Opened>();
	const [isBroken, setBroken] = useState(false);
	const [locked, setLocked] = useState<{
		answer: (password: string) => void;
		isWrong: boolean;
	}>();
	const [password, setPassword] = useState('');

	useEffect(() => {
		let isCurrent = true;
		let leave = () => {};

		const open = async () => {
			const task = await openPdf(src, (answer, isWrong) => {
				if (isCurrent) setLocked({ answer, isWrong });
			});

			leave = () => void task.destroy();
			if (!isCurrent) return leave();

			const document = await task.promise;
			const [first, outline] = await Promise.all([
				sizeOf(document, 1),
				document.getOutline().catch(() => null),
			]);
			const sizes = Array.from(
				{ length: document.numPages },
				() => first,
			);

			if (!isCurrent) return;

			setLocked(undefined);
			setPassword('');
			setOpened({
				document,
				outline: (outline ?? []) as OutlineItem[],
				sizes,
			});

			// most documents have pages of one size: the others are put right after
			for (let index = 1; index < sizes.length; index++) {
				sizes[index] = await sizeOf(document, index + 1);
				if (!isCurrent) return;
			}
			if (
				sizes.some(
					({ height, width }) =>
						height !== first.height || width !== first.width,
				)
			)
				setOpened((held) => held && { ...held, sizes: [...sizes] });
		};

		open().catch(() => {
			if (isCurrent) setBroken(true);
		});

		return () => {
			isCurrent = false;
			leave();
			setOpened(undefined);
			setBroken(false);
			setLocked(undefined);
		};
	}, [src]);

	if (opened)
		return (
			<OpenPdf
				keepAs={keepAs}
				key={src}
				labels={labels}
				opened={opened}
			/>
		);
	if (isBroken)
		return (
			<ViewerNote icon='file-text' isError>
				{texts.broken}
			</ViewerNote>
		);
	if (locked)
		return (
			<ViewerNote
				action={
					<form
						className={styles.unlock}
						onSubmit={(event) => {
							event.preventDefault();
							locked.answer(password);
						}}
					>
						<PasswordInput
							aria-label={texts.password}
							onChange={(event) =>
								setPassword(event.target.value)
							}
							size='sm'
							value={password}
						/>
						<Button size='sm' type='submit'>
							{texts.unlock}
						</Button>
					</form>
				}
				icon='lock'
			>
				{locked.isWrong ? texts.wrongPassword : texts.locked}
			</ViewerNote>
		);

	return (
		<div className={styles.loading}>
			<Spinner label={all.loading} />
		</div>
	);
};
