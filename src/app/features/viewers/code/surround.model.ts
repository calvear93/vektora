import { type LanguageId } from '../language.model.ts';

/** What a text can be put inside of. */
export type SurroundWith =
	'"' | "'" | '(' | '[' | '`' | '{' | 'if' | 'tag' | 'try';

const CLOSES: Readonly<Partial<Record<SurroundWith, string>>> = {
	'(': ')',
	'[': ']',
	'{': '}',
};

/** The languages with tags to put a text in. */
const TAGS = new Set(['html', 'jsx', 'markdown', 'php', 'tsx', 'vue', 'xml']);

/** How a language writes a block: what goes before the lines, and after them. */
interface Block {
	after: string;
	before: string;
}

/** Written in the place of what the person has to say, and chosen for them to. */
export const CONDITION = 'condition';

const braces = (before: string, after = '}'): Block => ({ after, before });
const IF = braces(`if (${CONDITION}) {`);
const BARE_IF = braces(`if ${CONDITION} {`);
const script = {
	if: IF,
	try: braces('try {', '} catch (error) {\n\tthrow error;\n}'),
};
const typed = (exception: string) => ({
	if: IF,
	try: braces('try {', `} catch (${exception}) {\n\tthrow;\n}`),
});

const BLOCKS: Readonly<
	Record<LanguageId, Readonly<Partial<Record<'if' | 'try', Block>>>>
> = {
	c: { if: IF },
	cpp: typed('const std::exception& error'),
	csharp: typed('Exception'),
	dart: { if: IF, try: braces('try {', '} catch (error) {\n\trethrow;\n}') },
	go: { if: BARE_IF },
	groovy: script,
	java: {
		if: IF,
		try: braces('try {', '} catch (Exception error) {\n\tthrow error;\n}'),
	},
	javascript: script,
	jsx: script,
	kotlin: {
		if: IF,
		try: braces('try {', '} catch (error: Exception) {\n\tthrow error\n}'),
	},
	objectscript: {
		if: BARE_IF,
		try: braces('try {', '} catch error {\n\tthrow error\n}'),
	},
	php: {
		if: braces(`if ($${CONDITION}) {`),
		try: braces(
			'try {',
			'} catch (Throwable $error) {\n\tthrow $error;\n}',
		),
	},
	powershell: {
		if: braces(`if ($${CONDITION}) {`),
		try: braces('try {', '} catch {\n\tthrow\n}'),
	},
	python: {
		if: braces(`if ${CONDITION}:`, ''),
		try: braces('try:', 'except Exception as error:\n\traise'),
	},
	rust: { if: BARE_IF },
	scala: { if: IF },
	shell: { if: braces(`if ${CONDITION}; then`, 'fi') },
	swift: { if: BARE_IF },
	tsx: script,
	typescript: script,
};

/**
 * What the text of a file can be put inside of, by its language.
 *
 * @param language - its grammar; nothing for plain text
 *
 * @returns the ways, in the order they are offered
 */
export const surroundings = (language: LanguageId | undefined) => {
	const blocks = language ? BLOCKS[language] : undefined;

	return [
		'"',
		"'",
		'`',
		'(',
		'[',
		'{',
		...(language && TAGS.has(language) ? (['tag'] as const) : []),
		...(blocks?.if ? (['if'] as const) : []),
		...(blocks?.try ? (['try'] as const) : []),
	] satisfies SurroundWith[];
};

/** A text put inside another, and what of it is chosen for the person to go on. */
export interface Surrounded {
	/** The parts to choose, from the start of the text. */
	chosen: Array<[from: number, to: number]>;
	text: string;
}

/**
 * Puts a text inside something.
 *
 * @param text - the text
 * @param by - what it goes in
 *
 * @returns the text, with what it held still chosen, or the name of its tag
 */
export const surrounded = (
	text: string,
	by: Exclude<SurroundWith, 'if' | 'try'>,
): Surrounded => {
	if (by === 'tag')
		return {
			chosen: [
				[1, 4],
				[text.length + 7, text.length + 10],
			],
			text: `<div>${text}</div>`,
		};

	return {
		chosen: [[1, text.length + 1]],
		text: `${by}${text}${CLOSES[by] ?? by}`,
	};
};

/**
 * Puts some whole lines inside a block of their language, a level deeper.
 *
 * @param lines - the lines
 * @param options - the block
 * @param options.by - which one
 * @param options.indent - what a level is written with
 * @param options.language - the language
 *
 * @returns the lines, with the condition chosen; nothing where there is no such block
 */
export const surroundedLines = (
	lines: readonly string[],
	{
		by,
		indent,
		language,
	}: { by: 'if' | 'try'; indent: string; language: LanguageId },
): Surrounded | undefined => {
	const block = BLOCKS[language]?.[by];

	if (!block) return undefined;

	const starts = lines
		.filter((line) => line.trim() !== '')
		.map((line) => /^\s*/u.exec(line)![0]);
	// the block starts where the least deep of its lines does
	const start =
		starts.toSorted((one, other) => one.length - other.length)[0] ?? '';
	const place = (part: string) =>
		part
			.split('\n')
			.map((line) => start + line.replaceAll('\t', indent))
			.join('\n');
	const text = [
		place(block.before),
		...lines.map((line) => (line.trim() === '' ? line : indent + line)),
		...(block.after === '' ? [] : [place(block.after)]),
	].join('\n');
	const at = by === 'if' ? text.indexOf(CONDITION) : text.length;

	return {
		chosen: [[at, by === 'if' ? at + CONDITION.length : at]],
		text,
	};
};
