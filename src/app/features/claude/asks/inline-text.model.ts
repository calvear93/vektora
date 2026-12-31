/** A piece of a line of Markdown. */
export type Inline =
	| { kind: 'code' | 'emphasis' | 'strong' | 'text'; text: string }
	| { kind: 'link'; text: string; url: string };

/** Code, a link, strong and emphasis; an underscore inside a word is not one. */
const PIECE =
	/`(?<code>[^\n`]+)`|\[(?<label>[^\n[\]]+)\]\((?<url>https?:\/\/[^\s()]+)\)|\*\*(?<strong>[^\n*]+)\*\*|(?<![\w*])[*_](?<emphasis>[^\s*_](?:[^\n*_]*[^\s*_])?)[*_](?![\w*])/gu;

/**
 * The pieces of a line a model wrote in Markdown: what it says within a line, and none
 * of what makes a page. Nothing of it is read as HTML.
 *
 * @param text - the line
 *
 * @returns its pieces, in order
 */
export const inlineOf = (text: string): Inline[] => {
	const pieces: Inline[] = [];
	let at = 0;

	for (const match of text.matchAll(PIECE)) {
		const { code, emphasis, label, strong, url } = match.groups!;

		if (match.index > at)
			pieces.push({ kind: 'text', text: text.slice(at, match.index) });
		at = match.index + match[0].length;

		if (code) pieces.push({ kind: 'code', text: code });
		else if (label && url) pieces.push({ kind: 'link', text: label, url });
		else if (strong) pieces.push({ kind: 'strong', text: strong });
		else if (emphasis) pieces.push({ kind: 'emphasis', text: emphasis });
	}

	if (at < text.length) pieces.push({ kind: 'text', text: text.slice(at) });

	return pieces;
};

/**
 * A line without its marks, for where only text can be.
 *
 * @param text - the line
 *
 * @returns its words
 */
export const plainOf = (text: string) =>
	inlineOf(text)
		.map((piece) => piece.text)
		.join('');
