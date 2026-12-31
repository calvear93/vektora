/*
 * The pieces a SQL script is made of, for any of the databases: enough to read how a schema
 * is made, not to know whether it is right.
 */

export type TokenKind = 'code' | 'name' | 'number' | 'sign' | 'text' | 'word';

export interface Token {
	/** `name` is one between quotes, `code` what is between two marks of dollars. */
	kind: TokenKind;
	from: number;
	/** What it says: without its quotes. */
	text: string;
	to: number;
	/** The same in capitals, only of a word: what is between quotes is no word. */
	word: string;
}

/** Where what begins with a mark ends, when the mark is written twice inside. */
const closed = (text: string, from: number, close: string) => {
	let at = from;

	while (at < text.length) {
		if (text[at] === close) {
			if (text[at + 1] !== close) return at + 1;
			at += 1;
		} else if (
			// `\'` is a quote in MySQL; elsewhere, `'\'` ends there
			close === "'" &&
			text.startsWith(String.raw`\'`, at) &&
			!/^'\s*(?:[),;]|$)/u.test(text.slice(at + 1, at + 9))
		)
			at += 1;

		at += 1;
	}

	return text.length;
};

const remarkEnd = (text: string, at: number) => {
	if (text.startsWith('--', at) || text.startsWith('#', at)) {
		// `#a` is a table of a while in SQL Server: a remark has room after it
		if (text[at] === '#' && !/^#(?:\s|$)/u.test(text.slice(at, at + 2)))
			return at;

		const end = text.indexOf('\n', at);

		return end === -1 ? text.length : end;
	}
	if (text.startsWith('/*', at)) {
		// `/*!40101 … */` is run by MySQL
		if (text[at + 2] === '!') return at;

		const end = text.indexOf('*/', at + 2);

		return end === -1 ? text.length : end + 2;
	}

	return at;
};

const DOLLARS = /\$(?:[A-Z_a-z]\w*)?\$/uy;
const WORD = /[\p{L}#@_][\p{L}\p{N}#$@_]*/uy;
const NUMBER = /\d+(?:\.\d+)?/uy;
const QUOTES: Record<string, string> = { '"': '"', '[': ']', '`': '`' };

const matched = (pattern: RegExp, text: string, at: number) => {
	pattern.lastIndex = at;

	return pattern.exec(text)?.[0];
};

/**
 * Reads a script as pieces, without its remarks.
 *
 * @param text - the script
 *
 * @returns the pieces, in order
 */
export const tokensOf = (text: string): Token[] => {
	const tokens: Token[] = [];
	const push = (kind: TokenKind, from: number, to: number, said: string) => {
		tokens.push({
			from,
			kind,
			text: said,
			to,
			word: kind === 'word' ? said.toUpperCase() : '',
		});

		return to;
	};
	let at = 0;

	while (at < text.length) {
		const char = text[at] ?? '';
		const past = remarkEnd(text, at);

		if (past > at) {
			at = past;
			continue;
		}
		if (/\s/u.test(char)) {
			at += 1;
			continue;
		}
		if (text.startsWith('/*!', at)) {
			at +=
				3 +
				(/^\d*/u.exec(text.slice(at + 3, at + 12))?.[0].length ?? 0);
			continue;
		}
		if (text.startsWith('*/', at)) {
			at += 2;
			continue;
		}

		const dollars = char === '$' ? matched(DOLLARS, text, at) : undefined;

		if (dollars !== undefined) {
			const open = at + dollars.length;
			const end = text.indexOf(dollars, open);
			const last = end === -1 ? text.length : end;

			at = push(
				'code',
				at,
				Math.min(last + dollars.length, text.length),
				text.slice(open, last),
			);
			continue;
		}
		if (char === "'") {
			const to = closed(text, at + 1, "'");

			at = push(
				'text',
				at,
				to,
				text.slice(at + 1, to - 1).replaceAll("''", "'"),
			);
			continue;
		}

		// `text[]` is a list in PostgreSQL, and `[a]` a name in SQL Server
		const close = /^\[\d*\]/u.test(text.slice(at, at + 12))
			? undefined
			: QUOTES[char];

		if (close !== undefined) {
			const to = closed(text, at + 1, close);

			at = push(
				'name',
				at,
				to,
				text.slice(at + 1, to - 1).replaceAll(close + close, close),
			);
			continue;
		}

		const word = matched(WORD, text, at);

		if (word !== undefined) {
			at = push('word', at, at + word.length, word);
			continue;
		}

		const number = matched(NUMBER, text, at);

		at =
			number === undefined
				? push('sign', at, at + 1, char)
				: push('number', at, at + number.length, number);
	}

	return tokens;
};

/** The words after which there is a block that has an `END` of its own. */
const isOpening = (tokens: readonly Token[], at: number) => {
	const { word } = tokens[at] ?? { word: '' };
	const next = tokens[at + 1]?.word ?? '';

	if (word === 'CASE') return tokens[at - 1]?.word !== 'END';

	return word === 'BEGIN' && !/^(?:TRAN|TRANSACTION|WORK)$/u.test(next);
};

/** `END IF`, `END LOOP`…: the end of what was not counted when it was opened. */
const OTHER_ENDS = new Set(['FOR', 'IF', 'LOOP', 'REPEAT', 'WHILE']);

/**
 * Takes a script to its statements. One that makes a routine goes to the end of its code:
 * to its last `END`, to a `GO`, or to the mark `DELIMITER` chose.
 *
 * @param text - the script
 *
 * @returns the pieces of each statement, without its end
 */
export const statementsOf = (text: string): Token[][] => {
	const lines = (at: number) => {
		const from = text.lastIndexOf('\n', at - 1) + 1;
		const to = text.indexOf('\n', at);

		return text.slice(from, to === -1 ? text.length : to).trim();
	};
	const tokens = tokensOf(text);
	const statements: Token[][] = [];
	const isBatched = tokens.some(
		({ from, word }) =>
			word === 'GO' && /^go(?:\s+\d+)?;?$/iu.test(lines(from)),
	);
	let now: Token[] = [];
	let mark = ';';
	let depth = 0;
	const end = () => {
		if (now.length > 0) statements.push(now);
		now = [];
		depth = 0;
	};

	for (let at = 0; at < tokens.length; at++) {
		const token = tokens[at]!;
		const line = /^(?:DELIMITER|GO)$/u.test(token.word)
			? lines(token.from)
			: '';

		if (/^go(?:\s+\d+)?;?$/iu.test(line)) {
			end();
			// `GO 5`
			while (
				tokens[at + 1]?.kind === 'number' &&
				lines(tokens[at + 1]!.from) === line
			)
				at += 1;
			continue;
		}
		if (/^delimiter\s+\S+$/iu.test(line)) {
			end();
			mark = line.split(/\s+/u)[1] ?? ';';

			const past = token.from + line.length;

			while (tokens[at + 1] && tokens[at + 1]!.from < past) at += 1;
			continue;
		}
		if (mark !== ';' && text.startsWith(mark, token.from)) {
			end();
			while (
				tokens[at + 1] &&
				tokens[at + 1]!.from < token.from + mark.length
			)
				at += 1;
			continue;
		}

		const isRoutine =
			now[0]?.word === 'CREATE' &&
			now
				.slice(0, 14)
				.some(({ word }) =>
					/^(?:EVENT|FUNCTION|PROC|PROCEDURE|TRIGGER)$/u.test(word),
				);

		if (isRoutine && isOpening(tokens, at)) depth += 1;
		else if (
			isRoutine &&
			token.word === 'END' &&
			!OTHER_ENDS.has(tokens[at + 1]?.word ?? '')
		)
			depth = Math.max(0, depth - 1);

		if (
			mark === ';' &&
			token.text === ';' &&
			token.kind === 'sign' &&
			depth === 0 &&
			!(isRoutine && isBatched)
		) {
			end();
			continue;
		}
		now.push(token);
	}
	end();

	return statements;
};
