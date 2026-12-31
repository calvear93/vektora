import { type DbColumn, type DbTable } from './dbml.model.ts';
import {
	bare,
	listIn,
	nameAt,
	nextWritten,
	pastClose,
	pastOne,
	type Settings,
	settingsAt,
	type Span,
	unquote,
} from './dbml.scan.ts';

/*
 * `.vdbml`: DBML with what it has no words for. All that is DBML is right in it, and goes
 * to the parser of DBML; what is of this format is read here, and is given to that parser
 * as room of the same size: whatever it says of a place is of the text as it is written.
 *
 * In a plain `.dbml` the same is kept in comments, which any other program goes past:
 *
 *   // @vektora
 *   // Procedure sales.close_month { … }
 *   // @vektora:end
 *
 *   Table a [ @vektora tags: [x], … between the marks of a comment … headercolor: #2e62c9] { … }
 */

/** What a box is of that DBML has no word for. */
export const VDBML_KINDS = [
	'function',
	'procedure',
	'sequence',
	'trigger',
	'type',
	'view',
] as const;

export type VdbmlKind = (typeof VDBML_KINDS)[number];

/** The word each of them begins with. */
export const VDBML_WORDS: Record<VdbmlKind, string> = {
	function: 'Function',
	procedure: 'Procedure',
	sequence: 'Sequence',
	trigger: 'Trigger',
	type: 'Type',
	view: 'View',
};

/** The settings of a table or of a relation that are only of this format. */
const OWN_SETTINGS = new Set(['animate', 'icon', 'tags']);

const OPENING =
	/(?<word>function|procedure|sequence|tag|trigger|type|view)[\t ]+(?=[\p{L}"_])/iuy;

/** One of its boxes, with where each of its parts is in the text. */
export interface VdbmlBox {
	columns: DbColumn[];
	kind: VdbmlKind;
	/** What it is written with that is no column: `uses`, `body`, `note`… */
	fields: Record<string, { span: Span; value: string }>;
	parts: string[];
	settings?: Settings;
	span: Span;
}

/** A setting of this format on something of DBML. */
export interface VdbmlMark {
	at: number;
	key: string;
	value: string;
}

export interface Vdbml {
	boxes: VdbmlBox[];
	marks: VdbmlMark[];
	/** The text for the parser of DBML: as long as the whole one. */
	plain: string;
	/** The colour of the tags that are given one. */
	tags: Record<string, string>;
	/** What of the text is only of this format, in order. */
	own: Span[];
}

/**
 * Whether a file may have more than DBML.
 *
 * @param path - its path or its name
 *
 * @returns whether it is a `.vdbml`
 */
export const isVdbml = (path: string) => /\.vdbml$/iu.test(path);

/** Room of the same size: the lines stay where they are. */
const blank = (text: string) => text.replaceAll(/[^\n\r]/gu, ' ');

const REMARK =
	/^(?<open>[\t ]*\/\/ @vektora[\t ]*\r?\n)(?<inside>[\s\S]*?)(?<end>^[\t ]*\/\/ @vektora:end[^\n\r]*)/gmu;

const INLINE = /(?<open>\/\*@vektora )(?<inside>[\s\S]*?)(?<end>\*\/)/gu;

// the text with what is kept in its comments in sight, each character where it was, and
// where that is
const unveil = (text: string) => {
	const spans: Span[] = [];
	const code = text
		.replaceAll(
			REMARK,
			(_, open: string, inside: string, end: string) =>
				blank(open) +
				inside.replaceAll(/^[\t ]*\/\/ ?/gmu, blank) +
				blank(end),
		)
		.replaceAll(
			INLINE,
			(_, open: string, inside: string, end: string) =>
				blank(open) + inside + blank(end),
		);

	for (const pattern of [REMARK, INLINE])
		for (const { 0: whole, index } of text.matchAll(pattern))
			spans.push([index, index + whole.length]);

	return { code, spans };
};

/** A code between fences, without the room its lines share at their start. */
const codeIn = (written: string) => {
	const lines = written
		.replace(/^```(?:[\t ]*(?:\w+[\t ]*)?\r?\n)?/u, '')
		.replace(/```$/u, '')
		.trimEnd()
		.split(/\r?\n/u);
	const room = Math.min(
		...lines
			.filter((line) => line.trim() !== '')
			.map((line) => line.length - line.trimStart().length),
	);

	return lines
		.map((line) => line.slice(Number.isFinite(room) ? room : 0).trimEnd())
		.join('\n');
};

const lineEnd = (text: string, from: number, last: number) => {
	let at = from;

	while (at < last && text[at] !== '\n' && !text.startsWith('//', at)) {
		// the settings of a column go after some room; the ones of a type do not
		if (text[at] === '[') at = pastClose(text, at);
		else at = pastOne(text, at);
	}

	return Math.min(at, last);
};

const has = (settings: Settings | undefined, ...keys: string[]) =>
	settings?.items.some(({ key }) => keys.includes(key)) ?? false;

const valueOf = (settings: Settings | undefined, wanted: string) =>
	settings?.items.find(({ key }) => key === wanted)?.value;

const DIRECTION = /(?<way>in|inout|out|returns)[\t ]+(?=\S)/iuy;

const directionAt = (text: string, at: number) => {
	DIRECTION.lastIndex = at;

	return DIRECTION.exec(text);
};

const columnAt = (
	text: string,
	from: number,
	to: number,
	kind: VdbmlKind,
	line: number,
): DbColumn | undefined => {
	const base = {
		isNotNull: false,
		isPrimary: false,
		isUnique: false,
		line,
		span: [from, to] as Span,
	};

	// `after insert, update`: it has no names in it
	if (kind === 'trigger')
		return { ...base, name: text.slice(from, to), type: '' };

	const isRoutine = kind === 'function' || kind === 'procedure';
	const way = isRoutine ? directionAt(text, from) : null;
	const direction = way?.[1]?.toLowerCase() as DbColumn['direction'];
	const start = from + (way?.[0].length ?? 0);
	const found = direction === 'returns' ? undefined : nameAt(text, start);

	if (direction !== 'returns' && !found) return;

	const rest = found ? found.span[1] : start;
	const open = text.slice(rest, to).search(/\s\[/u);
	const settings =
		open === -1 ? undefined : settingsAt(text, rest + open + 1);
	const note = valueOf(settings, 'note');

	return {
		...base,
		isNotNull: has(settings, 'not null'),
		isPrimary: has(settings, 'pk', 'primary key'),
		isUnique: has(settings, 'unique'),
		name: found ? found.parts.join('.') : 'returns',
		type: text.slice(rest, open === -1 ? to : rest + open).trim(),
		...(direction && { direction }),
		...(note !== undefined && { note: unquote(note) }),
	};
};

const FIELD = /(?<key>\w+)[\t ]*:[\t ]*/uy;

const boxAt = (
	text: string,
	from: number,
	kind: VdbmlKind,
	nameFrom: number,
	lineOf: (at: number) => number,
): VdbmlBox | undefined => {
	const name = nameAt(text, nameFrom);

	if (!name) return;

	let at = nextWritten(text, name.span[1]);
	let settings: Settings | undefined;

	if (text[at] === '[') {
		settings = settingsAt(text, at);
		at = nextWritten(text, settings.span[1]);
	}
	if (text[at] !== '{') return;

	const end = pastClose(text, at);
	const last = text[end - 1] === '}' ? end - 1 : end;
	const box: VdbmlBox = {
		columns: [],
		fields: {},
		kind,
		parts: name.parts,
		span: [from, end],
		...(settings && { settings }),
	};

	for (
		at = nextWritten(text, at + 1);
		at < last;
		at = nextWritten(text, at)
	) {
		FIELD.lastIndex = at;

		const field = FIELD.exec(text);
		const valueAt = at + (field?.[0].length ?? 0);
		const isWhole = field && /^(?:```|'|\[)/u.test(text.slice(valueAt));
		const to = isWhole
			? text[valueAt] === '['
				? pastClose(text, valueAt)
				: pastOne(text, valueAt)
			: lineEnd(text, valueAt, last);
		const written = text.slice(valueAt, to).trimEnd();

		if (field?.groups!.key === undefined) {
			const column = columnAt(
				text,
				at,
				at + written.length,
				kind,
				lineOf(at),
			);

			if (column) box.columns.push(column);
		} else {
			box.fields[field.groups!.key.toLowerCase()] = {
				span: [at, valueAt + written.length],
				value: written,
			};
		}
		at = Math.max(to, at + 1);
	}

	return box;
};

/** Where the lines of a text begin: what says the line of a place, from one. */
export const linesOf = (text: string) => {
	const starts = [0];

	for (
		let at = text.indexOf('\n');
		at !== -1;
		at = text.indexOf('\n', at + 1)
	)
		starts.push(at + 1);

	return (at: number) => {
		let low = 0;
		let high = starts.length;

		while (high - low > 1) {
			const middle = (low + high) >> 1;

			if ((starts[middle] ?? 0) <= at) low = middle;
			else high = middle;
		}

		return low + 1;
	};
};

/** Room for some of the settings of a list, and for the comma that is left over. */
const settingSpan = (
	text: string,
	{ items, span }: Settings,
	isOwn: (key: string) => boolean,
): Span[] => {
	const own = items.filter(({ key }) => isOwn(key));

	if (own.length === 0) return [];
	if (own.length === items.length) return [span];

	const spans: Span[] = [];
	const kept = items.filter(({ key }) => !isOwn(key));

	for (const item of own) {
		const isAfterKept = (kept[0]?.span[0] ?? 0) < item.span[0];

		if (isAfterKept) {
			// with the comma before it: the ones after may be of this format too
			const comma = text.lastIndexOf(',', item.span[0]);

			spans.push([comma, item.span[1]]);
		} else {
			const comma = text.indexOf(',', item.span[1]);

			spans.push([item.span[0], nextWritten(text, comma + 1)]);
		}
	}

	return spans;
};

/**
 * Reads what of a text is only of this format, and gives the rest for the parser of DBML.
 *
 * @param text - the text
 * @param isExtended - whether the file is a `.vdbml`; in a plain one only what is kept in
 *   its comments is read, and the parser is given it as it is
 *
 * @returns its boxes, its settings, and the text without them
 */
export const readVdbml = (text: string, isExtended: boolean): Vdbml => {
	const { code, spans } = unveil(text);
	const isVeiled = (at: number) =>
		spans.some(([from, to]) => from <= at && at < to);
	const lineOf = linesOf(text);
	const found: Vdbml = {
		boxes: [],
		marks: [],
		own: [],
		plain: text,
		tags: {},
	};
	/** Whether only room is before it, since the line or the last block. */
	let isStart = true;

	for (let at = 0; at < code.length;) {
		const mark = code[at] ?? '';

		OPENING.lastIndex = at;

		const opening = isStart ? OPENING.exec(code) : null;
		const word = opening?.[1]?.toLowerCase();

		if (opening && word === 'tag') {
			const name = nameAt(code, at + opening[0].length);
			const open = name ? nextWritten(code, name.span[1]) : at;

			if (name && code[open] === '[' && (isExtended || isVeiled(at))) {
				const settings = settingsAt(code, open);

				found.tags[name.parts.join('.')] = unquote(
					valueOf(settings, 'color') ?? '',
				);
				found.own.push([at, settings.span[1]]);
				at = settings.span[1];
				isStart = false;
				continue;
			}
		} else if (opening && word) {
			const box = boxAt(
				code,
				at,
				word as VdbmlKind,
				at + opening[0].length,
				lineOf,
			);

			if (box && (isExtended || isVeiled(at))) {
				found.boxes.push(box);
				found.own.push(box.span);
				at = box.span[1];
				continue;
			}
		}

		if (mark === '[') {
			const settings = settingsAt(code, at);
			const own = settings.items.filter(
				({ key, span }) =>
					OWN_SETTINGS.has(key) && (isExtended || isVeiled(span[0])),
			);

			for (const { key, span, value } of own)
				found.marks.push({ at: span[0], key, value });
			if (own.length > 0)
				found.own.push(
					...settingSpan(code, settings, (key) =>
						OWN_SETTINGS.has(key),
					),
				);
			at = settings.span[1];
			isStart = false;
			continue;
		}

		const next = pastOne(code, at);

		if (mark === '\n' || mark === '}' || mark === ';') isStart = true;
		else if (!/\s/u.test(mark) && next === at + 1) isStart = false;

		at = next;
	}

	if (!isExtended) return found;

	let plain = '';
	let from = 0;

	for (const span of found.own) {
		// what is in a comment is no DBML already
		if (isVeiled(span[0])) continue;

		plain += text.slice(from, span[0]) + blank(text.slice(...span));
		from = span[1];
	}
	found.plain = plain + text.slice(from);

	return found;
};

/** What each box is known by: a table may have its name. */
export const vdbmlId = (kind: VdbmlKind, parts: readonly string[]) =>
	`${kind}:${parts.filter((part, at) => at > 0 || part !== 'public' || parts.length === 1).join('.')}`;

/** The tags of a list of settings. */
export const tagsIn = (value: string | undefined) =>
	value === undefined ? undefined : listIn(value).map((tag) => bare(tag));

/** What a routine, a view or a trigger is made on, by its name. */
export const usesOf = ({ fields }: VdbmlBox) =>
	[fields.uses, fields.on].flatMap((field) =>
		field ? listIn(field.value) : [],
	);

// what a type or a sequence is: its fields are the rows of its box
const fieldRows = (
	{ fields, kind, span }: VdbmlBox,
	lineOf: (at: number) => number,
): DbColumn[] =>
	kind === 'type' || kind === 'sequence'
		? Object.entries(fields)
				.filter(
					([key]) => !['body', 'note', 'on', 'uses'].includes(key),
				)
				.map(([key, field]) => ({
					isField: true,
					isNotNull: false,
					isPrimary: false,
					isUnique: false,
					line: lineOf(field.span[0]),
					name: key,
					span: field.span[0] < span[1] ? field.span : span,
					type: field.value,
				}))
		: [];

/**
 * The boxes of this format as the diagram draws them.
 *
 * @param text - the text they are read from
 * @param read - what was read of it
 *
 * @returns a box for each
 */
export const boxesOf = (text: string, { boxes }: Vdbml): DbTable[] => {
	const lineOf = linesOf(text);

	return boxes.map((box) => {
		const { columns, fields, kind, parts, settings, span } = box;
		const tags = tagsIn(valueOf(settings, 'tags'));
		const color = valueOf(settings, 'color');
		const uses = usesOf(box);
		const note = fields.note && unquote(fields.note.value);

		return {
			columns: [...fieldRows(box, lineOf), ...columns],
			endLine: lineOf(span[1] - 1),
			id: vdbmlId(kind, parts),
			kind,
			line: lineOf(span[0]),
			name: vdbmlId(kind, parts).slice(kind.length + 1),
			span,
			...(fields.body && { body: codeIn(fields.body.value) }),
			...(color !== undefined && { color: unquote(color) }),
			...(tags && tags.length > 0 && { tags }),
			...(note !== undefined && { note }),
			...(uses.length > 0 && {
				uses: uses.map((one) =>
					(nameAt(one, 0)?.parts ?? [one])
						.filter(
							(part, at, all) =>
								at > 0 || all.length === 1 || part !== 'public',
						)
						.join('.'),
				),
			}),
			...(valueOf(settings, 'animate') === 'true' && {
				isAnimated: true,
			}),
		};
	});
};

/** What is done with what a plain DBML has no words for. */
export type PlainMode = 'comment' | 'drop';

/** How much of this format a text has. */
export const countOwn = ({ boxes, marks, tags }: Vdbml) => ({
	animated:
		marks.filter(({ key }) => key === 'animate').length +
		boxes.filter(({ settings }) => has(settings, 'animate')).length,
	boxes: boxes.length,
	tagged:
		marks.filter(({ key }) => key === 'tags').length +
		boxes.filter(({ settings }) => has(settings, 'tags')).length +
		Object.keys(tags).length,
});

/**
 * Writes a `.vdbml` as a DBML any program reads.
 *
 * @param text - the `.vdbml`
 * @param mode - whether what is only of this format is left in comments, which come back
 *   when Vektora opens it, or taken out
 *
 * @returns the DBML
 */
export const toPlainDbml = (text: string, mode: PlainMode) => {
	const read = readVdbml(text, true);
	const { spans } = unveil(text);
	const eol = text.includes('\r\n') ? '\r\n' : '\n';
	const blocks = new Set(read.boxes.map(({ span }) => span[0]));
	let plain = '';
	let from = 0;

	for (const [start, end] of read.own) {
		if (spans.some(([first, last]) => first <= start && start < last))
			continue;

		const written = text.slice(start, end);
		const lineFrom = text.lastIndexOf('\n', start - 1) + 1;
		const nextLine = text.indexOf('\n', end);
		const lineTo = nextLine === -1 ? text.length : nextLine;
		const isAlone =
			text.slice(lineFrom, start).trim() === '' &&
			/^\s*(?:\/\/[^\n]*)?$/u.test(text.slice(end, lineTo));
		const isBlock = blocks.has(start) || /^tag\s/iu.test(written);

		if (!isBlock) {
			plain +=
				text.slice(from, start) +
				(mode === 'comment' ? `/*@vektora ${written}*/` : '');
			// `Table a [tags: [x]] {` leaves one space, and not two
			if (mode === 'drop' && written.startsWith('['))
				plain = plain.replace(/ $/u, '');
			from = end;
			continue;
		}

		const [first, last] = isAlone
			? [Math.max(lineFrom, from), lineTo]
			: [start, end];

		plain += text.slice(from, first);

		if (mode === 'comment') {
			const lines = text
				.slice(first, last)
				.replace(/\r$/u, '')
				.split(/\r?\n/u)
				.map((line) => (line === '' ? '//' : `// ${line}`));

			plain += [
				...(isAlone ? [] : ['']),
				'// @vektora',
				...lines,
				'// @vektora:end',
				...(isAlone ? [] : ['']),
			].join(eol);
			from = text[last - 1] === '\r' ? last - 1 : last;
		} else {
			// nor the empty lines that parted it from what is next
			const room = /(?:^|\n)[\t ]*\r?\n$/u.test(plain)
				? /^\r?\n(?:[\t ]*\r?\n)*/u
				: /^\r?\n/u;

			from =
				last +
				(isAlone ? (room.exec(text.slice(last))?.[0].length ?? 0) : 0);
		}
	}
	plain += text.slice(from);

	return mode === 'drop' ? `${plain.trim()}${eol}` : plain;
};

/**
 * Brings back what a plain DBML has of this format in its comments.
 *
 * @param text - the DBML
 *
 * @returns the `.vdbml` it was written from
 */
export const fromPlainDbml = (text: string) =>
	text
		.replaceAll(REMARK, (_, open: string, inside: string) =>
			inside.replaceAll(/^[\t ]*\/\/ ?/gmu, '').replace(/\r?\n$/u, ''),
		)
		.replaceAll(INLINE, '$<inside>');
