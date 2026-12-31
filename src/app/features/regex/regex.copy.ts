import { type RegexWork } from './regex.model.ts';

/** The ways an expression is copied. */
export const COPY_FORMS = [
	'literal',
	'string',
	'match',
	'locate',
	'matcher',
	'plain',
] as const;

export type CopyForm = (typeof COPY_FORMS)[number];

const PIECES: Readonly<Record<string, string>> = {
	'\n': String.raw`\n`,
	'\r': String.raw`\r`,
	'\u2028': String.raw`\u2028`,
	'\u2029': String.raw`\u2029`,
};

/** An expression between slashes: the ones inside it are escaped, but not in a class. */
const literalOf = (pattern: string) => {
	let isInClass = false;
	let made = '';

	for (let at = 0; at < pattern.length; at += 1) {
		const char = pattern[at];

		if (char === '\\') {
			made += char;
			at += 1;
			made += PIECES[pattern[at]]?.slice(1) ?? pattern[at] ?? '';
			continue;
		}
		if (char === '[') isInClass = true;
		else if (char === ']') isInClass = false;

		made +=
			char === '/' && !isInClass
				? String.raw`\/`
				: (PIECES[char] ?? char);
	}

	return made || '(?:)';
};

/** A text of ObjectScript: a quote is written twice, and a break is not of it. */
const objectScriptText = (text: string) =>
	text
		.split(/(?<breaks>[\t\n\r]+)/u)
		.filter(Boolean)
		.map((piece) =>
			/^[\t\n\r]/u.test(piece)
				? `$CHAR(${[...piece].map((char) => char.codePointAt(0)).join(',')})`
				: `"${piece.replaceAll('"', '""')}"`,
		)
		.join('_') || '""';

/**
 * An expression as it is written in a program.
 *
 * @param work - the expression, with its options
 * @param form - how it is written
 *
 * @returns the code
 */
export const copyRegex = (
	{ flags, pattern }: Pick<RegexWork, 'flags' | 'pattern'>,
	form: CopyForm,
) => {
	if (form === 'plain') return pattern;
	if (form === 'literal') return `/${literalOf(pattern)}/${flags}`;
	if (form === 'string') return JSON.stringify(pattern);

	// ObjectScript has no options apart: they go in the expression
	const options = [...flags].filter((flag) => 'imsx'.includes(flag)).join('');
	const written = objectScriptText(
		options ? `(?${options})${pattern}` : pattern,
	);

	if (form === 'match') return `$MATCH(text, ${written})`;
	if (form === 'locate') return `$LOCATE(text, ${written}, 1, end, value)`;

	return [
		`Set matcher = ##class(%Regex.Matcher).%New(${written}, text)`,
		'While matcher.Locate() {',
		'    Write matcher.Start, ": ", matcher.Group, !',
		'}',
	].join('\n');
};
