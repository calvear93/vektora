/** How far a line is set in for each brace it is in. */
const INDENT = '  ';

const LONG_TEXT = "'''";

/** What the code of a routine is between. */
const FENCE = '```';

const countOf = (text: string, mark: string) => text.split(mark).length - 1;

// what of a line is code: not what is in a text, a comment or an expression
const codeOf = (line: string) => {
	const code = line
		.replaceAll(LONG_TEXT, '')
		.replaceAll(FENCE, '')
		.replaceAll(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`[^`]*`/gu, '');
	const comment = code.indexOf('//');

	return comment === -1 ? code : code.slice(0, comment);
};

// a line without the comments that begin and end in it, and whether one is left open
const withoutComments = (code: string) => {
	const closed = code.replaceAll(/\/\*[^*]*(?:\*(?!\/)[^*]*)*\*\//gu, '');
	const open = closed.indexOf('/*');

	return open === -1
		? { code: closed, isOpen: false }
		: { code: closed.slice(0, open), isOpen: true };
};

/**
 * Sets a DBML text in order: each line as far in as the braces around it say, with no
 * space left at its end and never two empty lines together. What is inside a text of
 * several lines (between three quotes) or a comment of several lines is left as it is
 * written.
 *
 * @param text - the DBML text
 *
 * @returns the same, in order
 */
export const formatDbml = (text: string) => {
	const lines: string[] = [];
	let depth = 0;
	/** What the line is inside of, that ends where its mark is found. */
	let inside: string | undefined;

	for (const raw of text.replaceAll('\r\n', '\n').split('\n')) {
		// the inside of a long text is the person's: its spaces are part of it
		if (inside !== undefined) {
			lines.push(raw.trimEnd());

			if (raw.includes(inside)) inside = undefined;

			continue;
		}

		const line = raw.trim();

		if (line === '') {
			if (lines.length > 0 && lines.at(-1) !== '') lines.push('');

			continue;
		}

		const { code, isOpen } = withoutComments(codeOf(line));
		// a line that begins by closing is at the depth of what it closes
		const own = Math.max(0, depth - (code.startsWith('}') ? 1 : 0));

		lines.push(INDENT.repeat(own) + line);
		depth = Math.max(0, depth + countOf(code, '{') - countOf(code, '}'));

		if (countOf(line, LONG_TEXT) % 2 === 1) inside = LONG_TEXT;
		else if (countOf(line, FENCE) % 2 === 1) inside = FENCE;
		else if (isOpen) inside = '*/';
	}

	while (lines.at(-1) === '') lines.pop();

	return `${lines.join('\n')}\n`;
};
