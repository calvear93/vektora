/** What a column holds. */
export type CsvKind = 'boolean' | 'date' | 'number' | 'text';

/** How the dates of a column are written: which number is the day is not told by them. */
export type DateReading = 'compact' | 'dmy' | 'iso' | 'mdy';

/** How a date is shown, or written when it is converted. */
export type DateShape =
	| 'dd-mm-yyyy'
	| 'dd/mm/yyyy'
	| 'long'
	| 'mm/dd/yyyy'
	| 'yyyy-mm-dd'
	| 'yyyymmdd';

export const DATE_READINGS: readonly DateReading[] = [
	'dmy',
	'mdy',
	'iso',
	'compact',
];

export const DATE_SHAPES: readonly DateShape[] = [
	'dd-mm-yyyy',
	'dd/mm/yyyy',
	'mm/dd/yyyy',
	'yyyy-mm-dd',
	'yyyymmdd',
	'long',
];

/** How the numbers of a column are written. */
export interface NumberReading {
	decimal: ',' | '.';
	/** What is put between each three digits; nothing when nothing is. */
	thousands: '' | "'" | ' ' | ',' | '.';
}

/** What is known of a column: found in it, or said by the person. */
export interface ColumnFacts {
	kind: CsvKind;
	number: NumberReading;
	date: DateReading;
	/** Whether its dates can be read with the day first and with the month first. */
	isAmbiguous?: boolean;
}

export const PLAIN_NUMBER: NumberReading = { decimal: '.', thousands: '' };

/** A date as it was written: its time, and what tells its zone, are not lost. */
interface DateParts {
	day: number;
	month: number;
	/** The time, in digits: `hhmmss`, as many as there were. */
	time: string;
	year: number;
	/** What went after: fractions of a second, the zone. */
	tail: string;
}

const COMPACT =
	/^(?<year>\d{4})(?<month>\d{2})(?<day>\d{2})(?<time>(?:\d{2}){1,3})?(?<tail>(?:\.\d+)?(?:[+-]\d{4})?)$/u;
const YEAR_FIRST = /^(?<one>\d{4})[-./](?<two>\d{1,2})[-./](?<three>\d{1,2})$/u;
const YEAR_LAST =
	/^(?<one>\d{1,2})[-./](?<two>\d{1,2})[-./](?<three>\d{4}|\d{2})$/u;
const CLOCK =
	/^(?<hour>\d{1,2}):(?<minute>\d{2})(?::(?<second>\d{2}))?(?<tail>(?:[,.]\d+)?(?:z|[+-]\d{2}:?\d{2})?)$/iu;

const pad = (value: number | string, size = 2) =>
	String(value).padStart(size, '0');

const isDay = ({ day, month, time, year }: DateParts) => {
	if (year < 1000 || month < 1 || month > 12 || day < 1) return false;
	// the day 0 of the next month is the last one of this
	if (day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return false;

	return (
		Number(time.slice(0, 2)) < 24 &&
		Number(time.slice(2, 4)) < 60 &&
		Number(time.slice(4, 6)) < 60
	);
};

/** A year of two digits: the ones to come within thirty are of this century. */
const wholeYear = (written: string) => {
	const year = Number(written);

	if (written.length === 4) return year;

	return year + (year <= (new Date().getFullYear() % 100) + 30 ? 2000 : 1900);
};

/** A date with its numbers together, as HL7 writes them: `20240131`, `20240131093000`. */
const readCompact = (written: string): DateParts | undefined => {
	const found = COMPACT.exec(written)?.groups;

	return (
		found && {
			day: Number(found.day),
			month: Number(found.month),
			tail: found.tail,
			time: found.time ?? '',
			year: Number(found.year),
		}
	);
};

/** A date with something between its numbers, and maybe its time after them. */
const readSpaced = (
	written: string,
	reading: 'dmy' | 'iso' | 'mdy',
): DateParts | undefined => {
	const gap = written.search(/[ t]/iu);
	const [date, clock] =
		gap === -1
			? [written]
			: [written.slice(0, gap), written.slice(gap + 1)];
	const found = (reading === 'iso' ? YEAR_FIRST : YEAR_LAST).exec(
		date,
	)?.groups;
	const time = clock === undefined ? {} : CLOCK.exec(clock)?.groups;

	if (!found || !time) return undefined;

	const { one, three, two } = found;
	const [day, month, year] = {
		dmy: [one, two, three],
		iso: [three, two, one],
		mdy: [two, one, three],
	}[reading];

	return {
		day: Number(day),
		month: Number(month),
		tail: time.tail ?? '',
		time: time.hour
			? pad(time.hour) + time.minute + (time.second ?? '')
			: '',
		year: wholeYear(year),
	};
};

/** Reads a date; nothing when the text is not one that exists. */
const readDate = (text: string, reading: DateReading) => {
	const parts =
		reading === 'compact'
			? readCompact(text.trim())
			: readSpaced(text.trim(), reading);

	return parts && isDay(parts) ? parts : undefined;
};

/**
 * A date written another way, its time and its zone with it.
 *
 * @param text - the date as it is written
 * @param reading - how it is read
 * @param shape - how it is to be written
 * @param locale - the language of the names of the months
 *
 * @returns the date; nothing when the text is not one
 */
export const reshapeDate = (
	text: string,
	reading: DateReading,
	shape: DateShape,
	locale?: string,
) => {
	const parts = readDate(text, reading);

	if (!parts) return undefined;

	const { day, month, tail, time, year } = parts;

	if (shape === 'yyyymmdd')
		return `${pad(year, 4)}${pad(month)}${pad(day)}${time}${tail.replace(':', '')}`;

	const clock = time.match(/.{2}/gu)?.join(':') ?? '';
	// an hour alone would not be read as a time
	const hour = clock.length === 2 ? `${clock}:00` : clock;
	const zone = /[+-]\d{4}$/u.test(tail)
		? `${tail.slice(0, -2)}:${tail.slice(-2)}`
		: tail;
	const date =
		shape === 'long'
			? new Intl.DateTimeFormat(locale, {
					day: 'numeric',
					month: 'short',
					timeZone: 'UTC',
					year: 'numeric',
				}).format(new Date(Date.UTC(year, month - 1, day)))
			: shape
					.replace('dd', pad(day))
					.replace('mm', pad(month))
					.replace('yyyy', pad(year, 4));

	return hour ? `${date} ${hour}${zone}` : date;
};

/** What a date is compared by. */
const dateValue = (text: string, reading: DateReading) => {
	const parts = readDate(text, reading);

	if (!parts) return Number.NaN;

	const { day, month, time, year } = parts;

	return Date.UTC(
		year,
		month - 1,
		day,
		Number(time.slice(0, 2)),
		Number(time.slice(2, 4)),
		Number(time.slice(4, 6)),
	);
};

/** What may go before a number and is of its sign, or of its money. */
const BEFORE = /^[+-]?[$£€]? ?[+-]?$/u;

/** A number apart from what goes around it: a sign of money, one of percentage. */
const partsOf = (text: string) => {
	const written = text.trim();
	const start = written.search(/\d/u);

	if (start === -1 || !BEFORE.test(written.slice(0, start))) return undefined;

	const end = written.endsWith('%')
		? written.slice(0, -1).trimEnd().length
		: written.length;

	return {
		after: written.slice(end),
		before: written.slice(0, start),
		digits: written.slice(start, end),
	};
};

/** The digits of a number, with a point as their decimal mark. */
const plainDigits = (
	written: string,
	{ decimal, thousands }: NumberReading,
) => {
	const [whole, fraction, more] = written.split(decimal);
	const groups = thousands ? whole.split(thousands) : [whole];
	const areWhole =
		groups.length === 1 ||
		(groups[0].length < 4 &&
			groups.slice(1).every((group) => group.length === 3));

	if (
		more !== undefined ||
		!areWhole ||
		![...groups, fraction ?? '0'].every((part) => /^\d+$/u.test(part))
	)
		return undefined;

	return fraction === undefined
		? groups.join('')
		: `${groups.join('')}.${fraction}`;
};

/**
 * The value of a number.
 *
 * @param text - the number as it is written
 * @param reading - how it is written
 *
 * @returns its value; `NaN` when the text is not one
 */
export const numberValue = (text: string, reading: NumberReading) => {
	const parts = partsOf(text);
	const digits = parts && plainDigits(parts.digits, reading);

	if (digits === undefined) return Number.NaN;

	return parts!.before.includes('-') ? -Number(digits) : Number(digits);
};

/** The digits of a number in groups of three. */
const grouped = (digits: string, mark: string) => {
	const groups: string[] = [];

	for (let end = digits.length; end > 0; end -= 3)
		groups.unshift(digits.slice(Math.max(0, end - 3), end));

	return groups.join(mark);
};

/**
 * A number with other marks, digit by digit as it was.
 *
 * @param text - the number as it is written
 * @param from - how it is written
 * @param to - how it is to be written
 *
 * @returns the number; nothing when the text is not one
 */
export const reshapeNumber = (
	text: string,
	from: NumberReading,
	to: NumberReading,
) => {
	const parts = partsOf(text);
	const digits = parts && plainDigits(parts.digits, from);

	if (digits === undefined) return undefined;

	const [whole, fraction] = digits.split('.');

	// what was around it stays: a sign of money, one of percentage
	return [
		parts!.before,
		to.thousands ? grouped(whole, to.thousands) : whole,
		fraction === undefined ? '' : to.decimal + fraction,
		parts!.after,
	].join('');
};

const YES = new Set(['sí', 'si', 'true', 'verdadero', 'yes']);
const NO = new Set(['false', 'falso', 'no']);

/**
 * What a value is compared by, for what its column holds.
 *
 * @param text - the value
 * @param facts - what is known of its column
 *
 * @returns a number; `NaN` when the value is not of that kind, or the column is of text
 */
export const orderValue = (text: string, facts: ColumnFacts) => {
	if (facts.kind === 'number') return numberValue(text, facts.number);
	if (facts.kind === 'date') return dateValue(text, facts.date);
	if (facts.kind === 'boolean') {
		const word = text.trim().toLowerCase();

		return YES.has(word) ? 1 : NO.has(word) ? 0 : Number.NaN;
	}

	return Number.NaN;
};

/** One with a zero before it, or too long to be counted with, is a name made of digits. */
const isCode = (text: string) => /^0\d/u.test(text) || /^\d{16,}$/u.test(text);

const READINGS: readonly NumberReading[] = [
	PLAIN_NUMBER,
	{ decimal: ',', thousands: '' },
	{ decimal: ',', thousands: '.' },
	{ decimal: '.', thousands: ',' },
	{ decimal: ',', thousands: ' ' },
	{ decimal: '.', thousands: "'" },
];

/**
 * What a column holds, by some of its values.
 *
 * @param values - the values; the empty ones say nothing
 *
 * @returns what it holds, and how it is written
 */
export const findFacts = (values: readonly string[]): ColumnFacts => {
	const told = values.map((value) => value.trim()).filter(Boolean);
	const facts: ColumnFacts = {
		date: 'dmy',
		kind: 'text',
		number: PLAIN_NUMBER,
	};

	if (told.length === 0) return facts;

	const areDates = (reading: DateReading) =>
		told.every((value) => readDate(value, reading) !== undefined);

	for (const reading of ['iso', 'compact'] as const)
		if (areDates(reading)) return { ...facts, date: reading, kind: 'date' };

	const isDayFirst = areDates('dmy');
	const isMonthFirst = areDates('mdy');

	if (isDayFirst || isMonthFirst)
		return {
			...facts,
			date: isDayFirst ? 'dmy' : 'mdy',
			isAmbiguous: isDayFirst && isMonthFirst,
			kind: 'date',
		};

	if (
		told.every(
			(value) =>
				!Number.isNaN(orderValue(value, { ...facts, kind: 'boolean' })),
		)
	)
		return { ...facts, kind: 'boolean' };

	if (told.some(isCode)) return facts;

	const number = READINGS.find((reading) =>
		told.every((value) => !Number.isNaN(numberValue(value, reading))),
	);

	return number ? { ...facts, kind: 'number', number } : facts;
};
