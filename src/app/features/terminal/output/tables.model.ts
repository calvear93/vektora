/*
 * What a program wrote that is better seen another way: a JSON, or a table drawn with
 * letters. When the columns are not sure, there is no table: one in pieces is worse than
 * the text it came from.
 */
import { copyRows } from '../../viewers/csv/csv.copy.ts';

/** A text of a terminal as a document. */
export interface Readable {
	extension: 'csv' | 'json';
	text: string;
}

type Row = readonly string[];

/** What the lines of a table are drawn with. */
const RULE = /^[\s+\-:=|\u2500-\u257f]+$/u;
const BAR = /(?<!\\)[|│┃║]/u;

const asCsv = ([titles = [], ...rows]: readonly Row[]): Readable => ({
	extension: 'csv',
	text: copyRows({ rows, titles }, 'csv', ','),
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const cellOf = (value: unknown) => {
	if (value === null || value === undefined) return '';

	return typeof value === 'object' ? JSON.stringify(value) : String(value);
};

const parsed = (text: string): unknown => {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
};

const recordsTable = (records: ReadonlyArray<Record<string, unknown>>) => {
	const names = [...new Set(records.flatMap((one) => Object.keys(one)))];

	return asCsv([
		names,
		...records.map((one) => names.map((name) => cellOf(one[name]))),
	]);
};

const jsonOf = (lines: readonly string[]): Readable | undefined => {
	const first = lines.findIndex((line) => /^\s*[[{]/u.test(line));

	if (first === -1) return undefined;

	const last = lines.findLastIndex((line) => /[\]}]\s*$/u.test(line));
	const body = lines.slice(first, last + 1);
	const text = body.join('\n');
	const value = parsed(text);

	if (value === undefined) {
		// one for each line, as the logs are written
		const records = body.map(parsed);

		return records.length > 1 && records.every(isRecord)
			? recordsTable(records)
			: undefined;
	}
	if (typeof value !== 'object' || value === null) return undefined;
	if (Array.isArray(value)) {
		if (value.length === 0) return undefined;
		if (value.every(isRecord)) return recordsTable(value);
	}

	// as it was written: a number that is too long for a script would come back as another
	return {
		extension: 'json',
		text: body.length > 1 ? text : JSON.stringify(value, null, 2),
	};
};

/** The runs of lines that are as asked, the longest first. */
const runsOf = (
	lines: readonly string[],
	isPart: (line: string) => boolean,
) => {
	const runs: string[][] = [];
	let isOpen = false;

	for (const line of lines) {
		if (!isPart(line)) {
			isOpen = false;
			continue;
		}
		if (isOpen) runs.at(-1)!.push(line);
		else runs.push([line]);
		isOpen = true;
	}

	return runs.toSorted((one, other) => other.length - one.length);
};

const cellsOf = (line: string, isBoxed: boolean) => {
	const cells = line.split(new RegExp(BAR, 'gu'));

	// between bars, what is out of them is nothing
	if (isBoxed) {
		cells.shift();
		if (cells.length > 1 && cells.at(-1)!.trim() === '') cells.pop();
	}

	return cells.map((cell) => cell.trim().replaceAll(String.raw`\|`, '|'));
};

/** A table with bars between its cells: of a database, of Markdown, or of a box. */
const barsOf = (lines: readonly string[]): Readable | undefined => {
	const [run] = runsOf(
		lines,
		(line) => line.trim() !== '' && (BAR.test(line) || RULE.test(line)),
	);

	// without a line under its titles, it is a text with bars in it
	if (
		!run?.some((line) => RULE.test(line) && /[-=\u2500-\u257f]/u.test(line))
	)
		return undefined;

	const written = run.filter((line) => !RULE.test(line));
	const isBoxed = written.every((line) => /^\s*[|│┃║]/u.test(line));
	const rows = written.map((line) => cellsOf(line, isBoxed));
	const width = rows[0]?.length ?? 0;

	return width > 1 &&
		rows.length > 1 &&
		rows.every((row) => row.length === width)
		? asCsv(rows)
		: undefined;
};

/** Cuts lines at some columns; nothing when one of them has a letter on the cut. */
const cutAt = (lines: readonly string[], cuts: readonly number[]) => {
	const rows = lines.map((line) =>
		[0, ...cuts].map((start, index) =>
			line.slice(start, cuts[index]).trim(),
		),
	);
	const isClean = lines.every((line) =>
		cuts.every((cut) => /^\s?$/u.test(line.charAt(cut))),
	);

	return isClean ? rows : undefined;
};

/** A table with a rule of dashes under each title, as PowerShell and `sqlcmd` draw it. */
const ruledOf = (lines: readonly string[]): Readable | undefined => {
	const at = lines.findIndex((line) => /^\s*-+(?:\s+-+)+\s*$/u.test(line));

	if (at < 1) return undefined;

	const end = lines.findIndex((line, index) => index > at && !line.trim());
	const body = lines.slice(at + 1, end === -1 ? undefined : end);
	const written = [lines[at - 1]!, ...body];
	const marks = [...lines[at]!.matchAll(/-+/gu)];
	const cuts: number[] = [];

	for (const [index, mark] of marks.slice(1).entries()) {
		const before = marks[index]!;
		const from = before.index + before[0].length;
		// a column is written to the left or to the right: what is blank in all of them
		// between two titles is what parts them
		let cut = mark.index - 1;

		while (
			cut >= from &&
			written.some((line) => /\S/u.test(line.charAt(cut)))
		)
			cut -= 1;
		if (cut < from) return undefined;

		cuts.push(cut);
	}

	const rows = cutAt(written, cuts);

	return rows && rows.length > 1 ? asCsv(rows) : undefined;
};

/** A table with nothing but its titles in capitals over it, as `docker ps` draws it. */
const listedOf = (lines: readonly string[]): Readable | undefined => {
	const at = lines.findIndex(
		(line) => /^[A-Z][^a-z]*$/u.test(line) && /\S {2,}\S/u.test(line),
	);

	if (at === -1) return undefined;

	const end = lines.findIndex((line, index) => index > at && !line.trim());
	const body = lines.slice(at, end === -1 ? undefined : end);
	const cuts = [...lines[at]!.matchAll(/(?<= {2})\S/gu)].map(
		({ index }) => index - 1,
	);
	const rows = cutAt(body, cuts);

	return rows && rows.length > 1 ? asCsv(rows) : undefined;
};

/**
 * What a text of a terminal is, when it is better seen as a table or as a JSON.
 *
 * @param text - what was written
 *
 * @returns the document; nothing for a text that is only that
 */
export const readableOf = (text: string): Readable | undefined => {
	const lines = text.split(/\r?\n/u).map((line) => line.trimEnd());

	return jsonOf(lines) ?? barsOf(lines) ?? ruledOf(lines) ?? listedOf(lines);
};
