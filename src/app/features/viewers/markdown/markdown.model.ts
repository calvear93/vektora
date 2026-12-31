/** Where a link of a Markdown page leads. */
export type LinkTarget =
	| {
			kind: 'file';
			/** The file, absolute, written with `/`. */
			path: string;
			/** The part of the page it points at, when the link names one. */
			anchor?: string;
	  }
	| { id: string; kind: 'anchor' }
	| { kind: 'external'; url: string }
	| { kind: 'ignored' };

const IGNORED: LinkTarget = { kind: 'ignored' };

/** A Windows drive at the start of a path: `C:\` or `C:/`. */
const DRIVE = /^(?<drive>[a-z]:)(?:[/\\]|$)/iu;

/** A scheme at the start of a link: `https:`, `mailto:`, `javascript:`. */
const SCHEME = /^[a-z][\d+\-.a-z]*:/iu;

const decoded = (text: string) => {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
};

/**
 * A path with its `.` and `..` followed, written with `/`. What stands before its
 * first folder (a drive, the root, a share) is kept and never climbed over.
 *
 * @param path - the path
 *
 * @returns the same folder or file, written one way
 */
export const tidyPath = (path: string) => {
	const slashed = path.replaceAll('\\', '/');
	const root =
		/^(?:[a-z]:\/?|\/\/[^/]+\/[^/]+\/?|\/)/iu.exec(slashed)?.[0] ?? '';
	const parts: string[] = [];

	for (const part of slashed.slice(root.length).split('/')) {
		if (part === '..') parts.pop();
		else if (part && part !== '.') parts.push(part);
	}

	const start = root && !root.endsWith('/') ? `${root}/` : root;

	return `${start}${parts.join('/')}`;
};

/**
 * The file a `file:` address names, with the part of it the address points at.
 *
 * @param link - an address with a scheme
 *
 * @returns the path, as a link writes it; nothing for another scheme, or a file of
 * another machine
 */
const fileOfUrl = (link: string) => {
	if (!/^file:/iu.test(link)) return undefined;

	try {
		const url = new URL(link);

		if (url.host && url.host !== 'localhost') return undefined;

		return `${url.pathname.replace(/^\/(?=[a-z]:)/iu, '')}${url.hash}`;
	} catch {
		return undefined;
	}
};

/**
 * A path a link writes, whole: from the folder of the page, from the root, or as it
 * is when it already says its drive.
 *
 * @param base - the folder of the page, written with `/`
 * @param path - the path of the link
 *
 * @returns the path, not yet tidied
 */
const fromFolder = (base: string, path: string) => {
	if (DRIVE.test(path)) return path;

	const drive = DRIVE.exec(base)?.groups?.drive;

	// from the root: of the drive the page is on, where there are drives
	if (/^[/\\]/u.test(path)) return drive ? `${drive}${path}` : path;

	return `${base}/${path}`;
};

/**
 * Where a link of a Markdown page leads: out to the web, to a file of this machine
 * (found from the folder of the page), or to a part of the page itself. A link of any
 * other kind leads nowhere.
 *
 * @param basePath - the folder of the page, absolute
 * @param href - the link, as the page writes it
 *
 * @returns where it leads
 */
export const resolveLink = (basePath: string, href: string): LinkTarget => {
	const link = href.trim();

	if (!link) return IGNORED;
	if (link.startsWith('#'))
		return link.length > 1
			? { id: decoded(link.slice(1)), kind: 'anchor' }
			: IGNORED;
	if (/^(?:https?|mailto):/iu.test(link))
		return { kind: 'external', url: link };
	// a link to another machine, whatever it is written like
	if (/^[/\\]{2}/u.test(link)) return IGNORED;

	const file =
		SCHEME.test(link) && !DRIVE.test(link) ? fileOfUrl(link) : link;

	if (file === undefined) return IGNORED;

	const [beforeAnchor, ...anchorParts] = file.split('#');
	const anchor = anchorParts.length > 0 ? anchorParts.join('#') : undefined;
	const path = decoded(beforeAnchor.split('?')[0]);

	if (!path) return IGNORED;

	const base = basePath.replaceAll('\\', '/');
	const tidy = tidyPath(fromFolder(base, path));

	// following `..` must not have led to another machine either
	if (tidy.startsWith('//') && !base.startsWith('//')) return IGNORED;

	return {
		kind: 'file',
		path: tidy,
		...(anchor ? { anchor: decoded(anchor) } : {}),
	};
};

/** Where a picture of a page is: in a file, in the page itself, or somewhere else. */
export type ImageKind = 'inline' | 'local' | 'remote';

/**
 * Where a picture of a page is. The page never calls out: a picture from somewhere
 * else is not asked for.
 *
 * @param source - the source of the picture, as the page writes it
 *
 * @returns `local` for a file of this machine, `inline` for a picture written in the
 * page, `remote` for anything that would be fetched or is not a picture
 */
export const imageKind = (source: string): ImageKind => {
	const link = source.trim();

	if (DRIVE.test(link)) return 'local';
	if (/^data:image\/(?:bmp|gif|jpeg|png|webp);/iu.test(link)) return 'inline';

	return /^[/\\]{2}/u.test(link) ||
		(SCHEME.test(link) && !/^file:/iu.test(link))
		? 'remote'
		: 'local';
};

/**
 * The name a heading is reached by from a link (`#getting-started`), the way the
 * sites that show Markdown make it.
 *
 * @param heading - the text of the heading
 *
 * @returns its name
 */
export const headingId = (heading: string) =>
	heading
		.trim()
		.toLowerCase()
		.replaceAll(/[^\s\p{L}\p{N}\-_]/gu, '')
		.replaceAll(/\s+/gu, '-');
