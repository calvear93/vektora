/** What an editor and the page beside it say when they are scrolled. */
export interface ScrolledLine {
	/** Which of the two was moved: the other one follows. */
	from: 'editor' | 'page';
	/** The line at its top, from 1; with a part of it when it is cut. */
	line: number;
	/** The file both show. */
	path: string;
}

const SCROLLED_LINE = 'vektora:scrolled-line';

/** How long a side that was moved by the other one says nothing. */
const QUIET = 200;

/**
 * Keeps one of the two sides with the other: it says where it is when a person moves
 * it, and goes where the other one says.
 *
 * @param side - which side it is, the file it shows and what is scrolled
 * @param readLine - gives the line at the top
 * @param goTo - puts a line at the top
 *
 * @returns stops it
 */
export const followScroll = (
	{
		from,
		path,
		scroller,
	}: { from: ScrolledLine['from']; path: string; scroller: HTMLElement },
	readLine: () => number | undefined,
	goTo: (line: number) => void,
) => {
	let frame = 0;
	let movedAt = -QUIET;

	const tell = () => {
		if (performance.now() - movedAt < QUIET) return;

		cancelAnimationFrame(frame);
		frame = requestAnimationFrame(() => {
			const line = readLine();

			if (line !== undefined)
				globalThis.dispatchEvent(
					new CustomEvent<ScrolledLine>(SCROLLED_LINE, {
						detail: { from, line, path },
					}),
				);
		});
	};
	const follow = (event: Event) => {
		const { detail } = event as CustomEvent<ScrolledLine>;

		if (detail.from === from || detail.path !== path) return;

		// moved by the other side: it does not answer back
		movedAt = performance.now();
		goTo(detail.line);
	};

	scroller.addEventListener('scroll', tell, { passive: true });
	globalThis.addEventListener(SCROLLED_LINE, follow);

	return () => {
		cancelAnimationFrame(frame);
		scroller.removeEventListener('scroll', tell);
		globalThis.removeEventListener(SCROLLED_LINE, follow);
	};
};
