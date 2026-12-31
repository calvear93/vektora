/** A place a frame was at. */
export interface PageStop {
	/** Its path from the folder the page is served from, as an address, with its anchor. */
	place: string;
	title: string;
	/** How far it was scrolled. */
	x: number;
	y: number;
}

/** The places a frame went through, and the one it is at. */
export interface PageTrail {
	at: number;
	stops: readonly PageStop[];
}

/** How many places are kept. */
const KEPT = 100;

export const NO_TRAIL: PageTrail = { at: -1, stops: [] };

/**
 * What a trail is once its frame says where it is. Going back in the page itself is told
 * the same as going on: a place that is next to the one before is gone back to, unless
 * a link was followed.
 *
 * @param trail - the trail so far
 * @param place - where the frame is
 * @param title - what the page calls itself
 * @param isFollowed - whether a link led there
 *
 * @returns the trail
 */
export const arrive = (
	{ at, stops }: PageTrail,
	place: string,
	title: string,
	isFollowed: boolean,
): PageTrail => {
	const named = (index: number) =>
		stops.map((stop, other) =>
			other === index ? { ...stop, title: title || stop.title } : stop,
		);

	if (stops[at]?.place === place) return { at, stops: named(at) };

	if (!isFollowed) {
		const near = [at - 1, at + 1].find(
			(index) => stops[index]?.place === place,
		);

		if (near !== undefined) return { at: near, stops: named(near) };
	}

	const next = [
		...stops.slice(0, at + 1),
		{ place, title, x: 0, y: 0 },
	].slice(-KEPT);

	return { at: next.length - 1, stops: next };
};

/**
 * Writes down how far the place on show is scrolled.
 *
 * @param trail - the trail
 * @param x - how far across
 * @param y - how far down
 *
 * @returns the trail
 */
export const scrolledTo = (
	{ at, stops }: PageTrail,
	x: number,
	y: number,
): PageTrail => ({
	at,
	stops: stops.map((stop, index) =>
		index === at ? { ...stop, x, y } : stop,
	),
});

/**
 * The file an address of a page is of, and the anchor in it.
 *
 * @param url - the address, whole
 * @param base - what the addresses of its folder start with
 *
 * @returns the path from that folder, and the anchor; nothing for another address, or
 * one that leads out of the folder
 */
export const placeIn = (url: string, base: string) => {
	if (!url.startsWith(base)) return undefined;

	const [address, ...anchor] = url.slice(base.length).split('#');
	const [path] = address.split('?');

	try {
		const decoded = decodeURIComponent(path);

		// a page can say any address: one that leads out of the folder is of nobody
		if (
			/[\0:\\]/u.test(decoded) ||
			decoded.startsWith('/') ||
			decoded.split('/').some((part) => part === '..')
		)
			return undefined;

		return {
			anchor: anchor.join('#'),
			path: decoded,
			place: url.slice(base.length),
		};
	} catch {
		return undefined;
	}
};

/** Whether a path of a page is one the frame itself shows: a page, or a folder of one. */
export const isPagePath = (path: string) =>
	path === '' ||
	path.endsWith('/') ||
	/\.html?$/iu.test(path) ||
	!path.slice(path.lastIndexOf('/') + 1).includes('.');
