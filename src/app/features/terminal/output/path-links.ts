/*
 * The files a terminal names, as links: they open with the same press as the
 * addresses. A path is a link only when what it names is there.
 */
import { type ILink, type ILinkProvider, type Terminal } from '@xterm/xterm';
import { type NamedPath } from '../../../ipc/ipc.model.ts';
import { pathsIn } from './paths.model.ts';
import { wholeLineAt } from './whole-line.ts';

/** A file or a folder a terminal names, with the line it tells. */
export interface PathLink extends NamedPath {
	line?: number;
}

export interface PathLinksOptions {
	/** Which of some paths are there, each in its place. */
	ask: (words: string[]) => Promise<ReadonlyArray<NamedPath | null>>;
	isOn: () => boolean;
	open: (link: PathLink, isBeside: boolean) => void;
	/** Whether a press on one is to open it. */
	opens: (event: MouseEvent) => boolean;
	/** The pointer is over one, or left it. */
	over: (link?: PathLink) => void;
}

/** How long what was asked is known, in milliseconds: a build makes files and takes them. */
const KNOWN = 5000;

/**
 * Makes what finds the files a terminal names.
 *
 * @param terminal - the terminal
 * @param options - who is asked, and what a press does
 *
 * @returns the provider of links
 */
export const createPathLinks = (
	terminal: Terminal,
	{ ask, isOn, open, opens, over }: PathLinksOptions,
): ILinkProvider => {
	let known = new Map<string, NamedPath | null>();
	let until = 0;

	const find = async (words: readonly string[]) => {
		if (Date.now() > until) {
			known = new Map();
			until = Date.now() + KNOWN;
		}

		const now = known;
		const missing = [...new Set(words)].filter((word) => !now.has(word));

		if (missing.length > 0) {
			const found = await ask(missing);

			for (const [index, word] of missing.entries())
				now.set(word, found[index] ?? null);
		}

		return words.map((word) => now.get(word) ?? null);
	};

	return {
		provideLinks: (y, tell) => {
			if (!isOn()) return tell(undefined);

			const { cells, text } = wholeLineAt(terminal, y - 1);
			const written = pathsIn(text);

			if (written.length === 0) return tell(undefined);

			void find(written.map(({ path }) => path))
				.then((found) => {
					const links = written.flatMap(
						({ from, line, to }, index): ILink[] => {
							const named = found[index];
							const start = cells[from];
							const end = cells[to - 1];

							if (!named || !start || !end) return [];

							const link = { ...named, ...(line && { line }) };

							return [
								{
									activate: (event) => {
										if (opens(event))
											open(link, event.shiftKey);
									},
									hover: () => over(link),
									leave: () => over(),
									range: {
										end: { x: end.x + 1, y: end.y + 1 },
										start: {
											x: start.x + 1,
											y: start.y + 1,
										},
									},
									text: text.slice(from, to),
								},
							];
						},
					);

					tell(links.length > 0 ? links : undefined);
				})
				.catch(() => tell(undefined));
		},
	};
};
