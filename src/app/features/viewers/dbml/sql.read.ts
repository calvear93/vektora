import {
	drawDatabase,
	type Drawn,
	eventsOf,
	type WrittenColumn,
	type WrittenKey,
	type WrittenRest,
	type WrittenRoutine,
	type WrittenTable,
} from './dbml.write.ts';
import { statementsOf, type Token } from './sql.scan.ts';

/*
 * Reads the statements that make a schema — of PostgreSQL, MySQL, SQL Server, SQLite, Oracle
 * or IRIS, as their tools write them — and tells what is in it. What does not make anything
 * of the schema is gone past: a dump also has rows, permissions and settings.
 */

/** The words a type ends at: from there on, it is said how the column is. */
const AFTER_TYPE = new Set([
	'AS',
	'AUTOINCREMENT',
	'AUTO_INCREMENT',
	'CHECK',
	'COLLATE',
	'COMMENT',
	'CONSTRAINT',
	'DEFAULT',
	'ENABLE',
	'ENCODE',
	'FOREIGN',
	'GENERATED',
	'IDENTITY',
	'INVISIBLE',
	'KEY',
	'NOT',
	'NULL',
	'ON',
	'PRIMARY',
	'REFERENCES',
	'ROWGUIDCOL',
	'SPARSE',
	'STORED',
	'UNIQUE',
	'VIRTUAL',
	'VISIBLE',
]);

const KINDS = new Set([
	'DOMAIN',
	'FUNCTION',
	'INDEX',
	'PROC',
	'PROCEDURE',
	'SEQUENCE',
	'TABLE',
	'TRIGGER',
	'TYPE',
	'VIEW',
]);

interface Name {
	schema: string;
	table: string;
}

/** The pieces of a statement, taken one after another. */
class Reader {
	at = 0;

	constructor(
		readonly source: string,
		readonly tokens: readonly Token[],
	) {}

	get now(): Token | undefined {
		return this.tokens[this.at];
	}

	is(...words: string[]) {
		return words.every(
			(word, index) => this.tokens[this.at + index]?.word === word,
		);
	}

	isSign(sign: string, ahead = 0) {
		const token = this.tokens[this.at + ahead];

		return token?.kind === 'sign' && token.text === sign;
	}

	/** Goes past some words, when they are there. */
	take(...words: string[]) {
		if (!this.is(...words)) return false;

		this.at += words.length;

		return true;
	}

	/** Goes to the next of some words that is not between brackets. */
	seek(...words: string[]) {
		let depth = 0;

		for (let at = this.at; at < this.tokens.length; at++) {
			const { kind, text, word } = this.tokens[at]!;

			if (kind === 'sign' && text === '(') depth += 1;
			else if (kind === 'sign' && text === ')') depth -= 1;
			else if (depth === 0 && words.includes(word)) {
				this.at = at;

				return true;
			}
		}

		return false;
	}

	/** `a`, `s.a`, `d.s.a`: the last two are what matters. */
	name(): Name | undefined {
		const parts: string[] = [];

		while (
			this.now &&
			(this.now.kind === 'word' || this.now.kind === 'name')
		) {
			parts.push(this.now.text);
			this.at += 1;
			if (!this.isSign('.')) break;
			this.at += 1;
			// `base..table`
			if (this.isSign('.')) this.at += 1;
		}

		const table = parts.at(-1);

		return table === undefined
			? undefined
			: { schema: parts.at(-2) ?? '', table };
	}

	/** What is between two brackets, by its commas; it is left after them. */
	list(): Reader[] {
		if (!this.isSign('(')) return [];

		const items: Token[][] = [[]];
		let depth = 0;

		for (; this.at < this.tokens.length; this.at++) {
			const token = this.tokens[this.at]!;
			const sign = token.kind === 'sign' ? token.text : '';

			if (sign === '(') depth += 1;
			if (sign === ')') depth -= 1;
			if (depth === 0) {
				this.at += 1;
				break;
			}
			if (sign === ',' && depth === 1) items.push([]);
			else if (sign !== '(' || depth > 1) items.at(-1)!.push(token);
		}

		return items
			.filter((item) => item.length > 0)
			.map((item) => new Reader(this.source, item));
	}

	/** The rest, by its commas. */
	parts(): Reader[] {
		const items: Token[][] = [[]];
		let depth = 0;

		for (const token of this.tokens.slice(this.at)) {
			const sign = token.kind === 'sign' ? token.text : '';

			if (sign === '(') depth += 1;
			if (sign === ')') depth -= 1;
			if (sign === ',' && depth === 0) items.push([]);
			else items.at(-1)!.push(token);
		}

		return items
			.filter((item) => item.length > 0)
			.map((item) => new Reader(this.source, item));
	}

	/** The text as it is written, from a piece to the one before another. */
	written(from: number, to = this.tokens.length) {
		const [first, last] = [this.tokens[from], this.tokens[to - 1]];

		return first && last && to > from
			? this.source.slice(first.from, last.to)
			: '';
	}

	/** A type: its quotes are gone, and its room is one. */
	type(stop: (token: Token) => boolean) {
		let said = '';
		let depth = 0;

		for (; this.now; this.at++) {
			const token = this.now;

			if (depth === 0 && stop(token)) break;
			if (token.kind === 'sign' && token.text === '(') depth += 1;
			if (token.kind === 'sign' && token.text === ')') depth -= 1;

			const text =
				token.kind === 'text'
					? `'${token.text.replaceAll("'", "''")}'`
					: token.text;
			const isApart =
				said !== '' &&
				token.kind !== 'sign' &&
				!/[(.[]$/u.test(said) &&
				!(depth > 0 && said.endsWith(','));

			said += isApart ? ` ${text}` : text;
		}

		return said.trim();
	}
}

const isEndOfType = ({ word }: Token) => AFTER_TYPE.has(word);

/** The columns of a key or of an index, with how each is ordered left aside. */
const columnsIn = (list: readonly Reader[]) =>
	list.flatMap((item) => {
		const [first, second] = item.tokens;

		if (!first) return [];

		const isName =
			(first.kind === 'word' || first.kind === 'name') &&
			!(second?.kind === 'sign' && /^[*+\-./:|]$/u.test(second.text)) &&
			// `lower(a)` is an expression, and `a(10)` the beginning of a column
			!(
				second?.kind === 'sign' &&
				second.text === '(' &&
				item.tokens[2]?.kind !== 'number'
			);
		let last = item.tokens.length;

		while (
			last > 1 &&
			/^(?:ASC|DESC|FIRST|LAST|NULLS)$/u.test(item.tokens[last - 1]!.word)
		)
			last -= 1;

		return [
			isName
				? { text: first.text }
				: { isExpression: true, text: item.written(0, last) },
		];
	});

const textsOf = (list: readonly Reader[]) =>
	columnsIn(list).map(({ text }) => text);

/** What is done with a key when what it points at goes, or changes. */
const readActions = (reader: Reader) => {
	const actions: Pick<WrittenKey, 'onDelete' | 'onUpdate'> = {};

	for (; reader.now; reader.at++) {
		if (!reader.is('ON')) continue;

		const what = reader.tokens[reader.at + 1]?.word;
		const [first, second] = [
			reader.tokens[reader.at + 2]?.word ?? '',
			reader.tokens[reader.at + 3]?.word ?? '',
		];
		const action =
			first === 'SET' || first === 'NO'
				? `${first} ${second}`.toLowerCase()
				: first.toLowerCase();

		if (
			!['cascade', 'restrict', 'set default', 'set null'].includes(action)
		)
			continue;
		if (what === 'DELETE') actions.onDelete = action;
		if (what === 'UPDATE') actions.onUpdate = action;
	}

	return actions;
};

class Schema {
	readonly tables: WrittenTable[] = [];
	readonly rest: WrittenRest & {
		others: NonNullable<WrittenRest['others']>;
	} = { enums: [], indexes: [], keys: [], others: [], routines: [] };

	find({ schema, table }: Name) {
		const same = (a: string, b: string) =>
			a.toLowerCase() === b.toLowerCase();

		return (
			this.tables.find(
				(one) => same(one.table, table) && same(one.schema, schema),
			) ??
			// a script may say the schema only the first time
			(schema === ''
				? this.tables.find((one) => same(one.table, table))
				: undefined)
		);
	}

	/** Points a column, or several, at the ones of another table. */
	points(own: Name, columns: string[], reader: Reader) {
		const target = reader.name();

		if (!target) return;

		this.rest.keys.push({
			columns,
			schema: own.schema,
			table: own.table,
			toColumns: textsOf(reader.list()),
			toSchema: target.schema,
			toTable: target.table,
			...readActions(reader),
		});
	}

	/** `PRIMARY KEY (a, b)` and the like; no when it is not one of them. */
	constraint(own: Name, reader: Reader): boolean {
		const table = this.find(own);
		let name: string | undefined;

		if (reader.is('CONSTRAINT')) {
			reader.at += 1;
			if (
				!reader.is('PRIMARY') &&
				!reader.is('UNIQUE') &&
				!reader.is('FOREIGN') &&
				!reader.is('CHECK')
			)
				name = reader.name()?.table;
		}
		if (reader.take('PRIMARY', 'KEY')) {
			while (reader.now && !reader.isSign('(')) reader.at += 1;

			const columns = columnsIn(reader.list());

			for (const column of table?.columns ?? [])
				if (columns.some(({ text }) => text === column.name))
					column.primaryKey = true;
			this.rest.indexes.push({
				...own,
				columns,
				isPrimary: true,
				isUnique: true,
			});

			return true;
		}
		if (reader.take('FOREIGN', 'KEY')) {
			while (reader.now && !reader.isSign('(')) reader.at += 1;

			const columns = textsOf(reader.list());

			if (reader.take('REFERENCES')) this.points(own, columns, reader);

			return true;
		}

		const first = reader.now;
		const isIndex =
			first?.kind === 'word' &&
			/^(?:FULLTEXT|INDEX|KEY|SPATIAL|UNIQUE)$/u.test(first.word);
		// `key varchar(20)` is a column: an index has its columns after its name
		const opens = reader.tokens.findIndex(
			({ kind, text }) => kind === 'sign' && text === '(',
		);
		const between = reader.tokens.slice(reader.at + 1, opens);

		if (
			isIndex &&
			opens !== -1 &&
			(first.word !== 'KEY' ||
				between.length === 0 ||
				(between.length === 1 &&
					reader.tokens[opens + 1]?.kind !== 'number'))
		) {
			const own_ = between.find(
				({ kind, word }) =>
					kind === 'name' ||
					(kind === 'word' &&
						!/^(?:BTREE|CLUSTERED|HASH|INDEX|KEY|NONCLUSTERED|USING)$/u.test(
							word,
						)),
			)?.text;

			reader.at = opens;

			const columns = columnsIn(reader.list());
			const isUnique = first.word === 'UNIQUE';
			const only = columns.length === 1 ? columns[0] : undefined;
			const column = table?.columns.find(
				(one) => one.name === only?.text,
			);

			// one that nobody named, of a column, is said in the column
			if (isUnique && column && name === undefined && own_ === undefined)
				column.unique = true;
			else
				this.rest.indexes.push({
					...own,
					columns,
					isPrimary: false,
					isUnique,
					...((name ?? own_) !== undefined && { name: name ?? own_ }),
				});

			return true;
		}

		return (
			name !== undefined ||
			(first?.kind === 'word' &&
				/^(?:CHECK|EXCLUDE|LIKE|PERIOD)$/u.test(first.word) &&
				(opens === reader.at + 1 || first.word !== 'CHECK'))
		);
	}

	column(own: Name, reader: Reader) {
		const table = this.find(own);
		const name = reader.now?.text;

		if (!table || !reader.now || !/^(?:name|word)$/u.test(reader.now.kind))
			return;
		reader.at += 1;

		const column: WrittenColumn = {
			name: name ?? '',
			nullable: true,
			primaryKey: false,
			type: reader.type(
				(token) =>
					isEndOfType(token) ||
					(token.word === 'CHARACTER' &&
						reader.tokens[reader.at + 1]?.word === 'SET'),
			),
		};

		while (reader.now) {
			if (reader.take('NOT', 'NULL')) column.nullable = false;
			else if (reader.take('PRIMARY', 'KEY')) column.primaryKey = true;
			else if (reader.take('UNIQUE')) column.unique = true;
			else if (reader.take('DEFAULT')) {
				const from = reader.at;

				// what comes first is of it: `DEFAULT NULL`
				reader.at += 1;
				if (reader.isSign('(')) reader.list();
				while (reader.now && !isEndOfType(reader.now)) {
					if (reader.isSign('(')) reader.list();
					else reader.at += 1;
				}
				column.default = reader.written(from, reader.at);
				if (/^null$/iu.test(column.default)) delete column.default;
				if (/^\(*nextval\(/iu.test(column.default ?? '')) {
					column.increment = true;
					delete column.default;
				}
			} else if (reader.take('REFERENCES')) {
				const { at } = reader;

				this.points(own, [column.name], reader);
				// what is said of the key was read to the end: the rest is of the column
				reader.at = at;
				reader.name();
				reader.list();
			} else if (
				reader.is('COMMENT') &&
				reader.tokens[reader.at + 1]?.kind === 'text'
			) {
				column.note = reader.tokens[reader.at + 1]!.text;
				reader.at += 2;
			} else {
				if (
					reader.is('AUTO_INCREMENT') ||
					reader.is('AUTOINCREMENT') ||
					reader.is('IDENTITY')
				)
					column.increment = true;
				else if (reader.is('GENERATED')) {
					const said = reader.tokens
						.slice(reader.at, reader.at + 6)
						.map(({ word }) => word);

					if (said.includes('IDENTITY')) column.increment = true;
				}
				reader.at += 1;
				if (reader.isSign('(')) reader.list();
			}
		}

		const before = table.columns.findIndex(
			(one) => one.name === column.name,
		);

		if (before === -1) table.columns.push(column);
		else table.columns[before] = column;
	}

	table(reader: Reader) {
		reader.take('IF', 'NOT', 'EXISTS');

		const own = reader.name();

		// `CREATE TABLE a AS SELECT…` does not say its columns
		if (!own || !reader.isSign('(')) return;

		const table: WrittenTable = { ...own, columns: [] };
		const items = reader.list();

		this.tables.push(table);
		// the columns first: what is said of several of them may be before
		const rest = items.filter((item) => {
			const first = item.now;
			const isApart =
				first?.kind === 'word' &&
				/^(?:CHECK|CONSTRAINT|EXCLUDE|FOREIGN|FULLTEXT|INDEX|KEY|LIKE|PERIOD|PRIMARY|SPATIAL|UNIQUE)$/u.test(
					first.word,
				);

			if (!isApart) this.column(own, item);

			return isApart;
		});

		for (const item of rest)
			if (!this.constraint(own, item)) {
				item.at = 0;
				this.column(own, item);
			}

		// `COMMENT='…'` of MySQL
		for (; reader.now; reader.at++) {
			const after =
				reader.tokens[reader.at + (reader.isSign('=', 1) ? 2 : 1)];

			if (reader.is('COMMENT') && after?.kind === 'text')
				table.note = after.text;
		}
	}

	alter(reader: Reader) {
		if (!reader.take('TABLE')) return;
		reader.take('IF', 'EXISTS');
		reader.take('ONLY');

		const own = reader.name();
		const table = own && this.find(own);

		if (!own || !table) return;
		own.schema = table.schema;
		own.table = table.table;

		let isAdding = false;

		for (const part of reader.parts()) {
			if (part.take('WITH')) part.at += 1;
			if (
				part.take('ALTER') ||
				part.take('MODIFY') ||
				part.take('CHANGE')
			) {
				isAdding = false;
				part.take('COLUMN');

				const column = table.columns.find(
					({ name }) => name === part.now?.text,
				);
				const said = part.written(part.at);

				if (
					column &&
					/\b(?:auto_increment|identity|nextval)\b/iu.test(said)
				)
					column.increment = true;
				if (column && /\bset\s+not\s+null\b/iu.test(said))
					column.nullable = false;
				continue;
			}
			if (part.take('ADD')) isAdding = true;
			// `ADD a int, b int` of SQL Server
			if (!isAdding) continue;

			const items = part.isSign('(') ? part.list() : [part];

			for (const item of items) {
				const from = item.at;
				const isDefault =
					item.is('DEFAULT') ||
					(item.is('CONSTRAINT') &&
						item.tokens[from + 2]?.word === 'DEFAULT');

				if (isDefault) {
					// `ADD CONSTRAINT d DEFAULT (0) FOR a`
					item.seek('DEFAULT');

					const open = item.at + 1;

					if (!item.seek('FOR')) continue;

					const value = item.written(open, item.at);
					const column = table.columns.find(
						({ name }) => name === item.tokens[item.at + 1]?.text,
					);

					if (column) column.default = value;
					continue;
				}
				if (this.constraint(own, item)) continue;
				item.at = from;
				item.take('COLUMN');
				item.take('IF', 'NOT', 'EXISTS');
				this.column(own, item);
			}
		}
	}

	index(reader: Reader, isUnique: boolean) {
		reader.take('CONCURRENTLY');
		reader.take('IF', 'NOT', 'EXISTS');

		const name = reader.is('ON') ? undefined : reader.name()?.table;

		if (!reader.seek('ON')) return;
		reader.at += 1;
		reader.take('ONLY');

		const said = reader.name();
		const table = said && this.find(said);

		if (!table) return;
		while (reader.now && !reader.isSign('(')) reader.at += 1;

		this.rest.indexes.push({
			columns: columnsIn(reader.list()),
			isPrimary: false,
			isUnique,
			schema: table.schema,
			table: table.table,
			...(name !== undefined && { name }),
		});
	}

	view(reader: Reader) {
		reader.take('IF', 'NOT', 'EXISTS');

		const own = reader.name();

		if (!own) return;

		const columns = textsOf(reader.list());

		if (!reader.seek('AS')) return;

		this.rest.routines.push({
			body: reader.written(reader.at + 1),
			kind: 'view',
			name: own.table,
			parameters: [],
			schema: own.schema,
		});
		if (columns.length > 0)
			this.tables.push({
				...own,
				columns: columns.map((name) => ({
					name,
					nullable: true,
					primaryKey: false,
					type: '',
				})),
			});
	}

	routine(reader: Reader, kind: 'function' | 'procedure') {
		const own = reader.name();

		if (!own) return;

		const isListed = reader.isSign('(');
		let given: Reader[];

		if (isListed) given = reader.list();
		else {
			// `CREATE PROCEDURE a @b int, @c int OUTPUT AS`
			const from = reader.at;
			const end = reader.seek('AS', 'WITH', 'IS', 'BEGIN')
				? reader.at
				: from;

			given = new Reader(
				reader.source,
				reader.tokens.slice(from, end),
			).parts();
		}

		const routine: WrittenRoutine = {
			body: reader.written(0),
			kind,
			name: own.table,
			schema: own.schema,
			parameters: given.flatMap((item, index) => {
				let direction = 'in';

				if (item.take('IN'))
					direction = item.take('OUT') ? 'inout' : 'in';
				else if (item.take('OUT')) direction = 'out';
				else if (item.take('INOUT')) direction = 'inout';
				else item.take('VARIADIC');

				const isNamed =
					item.tokens.length - item.at > 1 &&
					item.tokens[item.at + 1]?.kind !== 'sign';
				const name = isNamed
					? (item.now?.text ?? '')
					: `arg${index + 1}`;

				if (isNamed) item.at += 1;
				item.take('AS');
				if (item.take('IN'))
					direction = item.take('OUT') ? 'inout' : 'in';
				else if (item.take('OUT')) direction = 'out';

				const type = item.type(
					({ kind: what, text, word }) =>
						/^(?:DEFAULT|OUT|OUTPUT|READONLY)$/u.test(word) ||
						(what === 'sign' && /^[:=]$/u.test(text)),
				);

				if (item.tokens.some(({ word }) => word === 'OUTPUT'))
					direction = 'out';

				return type === ''
					? []
					: [{ direction, name: name.replace(/^@/u, ''), type }];
			}),
		};

		if (reader.is('RETURNS') || reader.is('RETURN')) {
			reader.at += 1;
			routine.returns = reader.type(
				({ kind: what, word }) =>
					what === 'code' ||
					/^(?:AS|BEGIN|COMMENT|CONTAINS|DETERMINISTIC|IMMUTABLE|IS|LANGUAGE|MODIFIES|NO|NOT|PROCEDURE|READS|RETURN|SQL|STABLE|STRICT|VOLATILE|WITH)$/u.test(
						word,
					),
			);
		}
		this.rest.routines.push(routine);
	}

	trigger(reader: Reader) {
		reader.take('IF', 'NOT', 'EXISTS');

		const own = reader.name();
		const body = reader.written(0);

		if (!own || !reader.seek('ON') || eventsOf(body) === undefined) return;
		reader.at += 1;

		const said = reader.name();

		if (!said) return;

		const table = this.find(said);

		this.rest.routines.push({
			body,
			kind: 'trigger',
			name: own.table,
			on: table?.table ?? said.table,
			onSchema: table?.schema ?? said.schema,
			parameters: [],
			schema:
				own.schema === '' ? (table?.schema ?? said.schema) : own.schema,
		});
	}

	type(reader: Reader) {
		const own = reader.name();

		if (!own) return;

		const place = { name: own.table, schema: own.schema };

		if (reader.take('AS', 'ENUM')) {
			this.rest.enums.push({
				...place,
				values: reader
					.list()
					.flatMap(({ now }) => (now ? [now.text] : [])),
			});

			return;
		}
		// `CREATE TYPE a AS (b int)` and `AS TABLE` are of columns: there is no box for them
		if (!reader.take('FROM') && !reader.take('AS')) return;
		if (
			!reader.now ||
			reader.isSign('(') ||
			reader.is('TABLE') ||
			reader.is('OBJECT')
		)
			return;

		this.rest.others.push({
			...place,
			fields: { base: reader.type(isEndOfType) },
			kind: 'type',
		});
	}

	sequence(reader: Reader) {
		reader.take('IF', 'NOT', 'EXISTS');

		const own = reader.name();

		if (!own) return;

		const numberAfter = (word: string, other: string) => {
			const at = reader.tokens.findIndex((token) => token.word === word);

			if (at === -1) return;

			const next =
				reader.tokens[at + 1]?.word === other ? at + 2 : at + 1;
			const isNegative = reader.tokens[next]?.text === '-';
			const number = reader.tokens[isNegative ? next + 1 : next];

			return number?.kind === 'number'
				? `${isNegative ? '-' : ''}${number.text}`
				: undefined;
		};

		this.rest.others.push({
			fields: {
				increment: numberAfter('INCREMENT', 'BY') ?? '1',
				start: numberAfter('START', 'WITH') ?? '1',
			},
			kind: 'sequence',
			name: own.table,
			schema: own.schema,
		});
	}

	comment(reader: Reader) {
		if (!reader.take('ON')) return;

		const isColumn = reader.is('COLUMN');

		if (!isColumn && !reader.is('TABLE')) return;
		reader.at += 1;

		const parts: string[] = [];

		while (reader.now && !reader.is('IS')) {
			if (reader.now.kind !== 'sign') parts.push(reader.now.text);
			reader.at += 1;
		}

		const text = reader.tokens[reader.at + 1];
		const column = isColumn ? parts.pop() : undefined;
		const table = this.find({
			schema: parts.at(-2) ?? '',
			table: parts.at(-1) ?? '',
		});

		if (!table || text?.kind !== 'text') return;
		if (!isColumn) table.note = text.text;

		const noted = table.columns.find(({ name }) => name === column);

		if (noted) noted.note = text.text;
	}

	take(reader: Reader) {
		if (reader.take('ALTER')) return this.alter(reader);
		if (reader.take('COMMENT')) return this.comment(reader);
		if (!reader.take('CREATE')) return;

		// `OR REPLACE`, `DEFINER = …`, `GLOBAL TEMPORARY`: what is made is said after them
		const kind = reader.tokens.findIndex(
			({ word }, at) => at < 16 && KINDS.has(word),
		);

		if (kind === -1) return;

		const isUnique = reader.tokens
			.slice(0, kind)
			.some(({ word }) => word === 'UNIQUE');

		reader.at = kind + 1;

		switch (reader.tokens[kind]!.word) {
			case 'DOMAIN':
			case 'TYPE':
				return this.type(reader);
			case 'FUNCTION':
				return this.routine(reader, 'function');
			case 'INDEX':
				return this.index(reader, isUnique);
			case 'PROC':
			case 'PROCEDURE':
				return this.routine(reader, 'procedure');
			case 'SEQUENCE':
				return this.sequence(reader);
			case 'TABLE':
				return this.table(reader);
			case 'TRIGGER':
				return this.trigger(reader);
			default:
				return this.view(reader);
		}
	}
}

/**
 * Draws what a SQL script makes.
 *
 * @param text - the script
 *
 * @returns the text of its diagram, empty when it makes nothing that is drawn
 */
export const drawSql = (text: string): Drawn => {
	const schema = new Schema();

	for (const tokens of statementsOf(text))
		schema.take(new Reader(text, tokens));

	const { rest, tables } = schema;

	// a key may point at a table by its name alone, or at one that is made after
	for (const key of rest.keys) {
		const target = schema.find({
			schema: key.toSchema,
			table: key.toTable,
		});

		if (target) {
			key.toSchema = target.schema;
			key.toTable = target.table;
		}
	}
	// SQL does not tell `Id` from `id`: a diagram does
	const written = (own: Name, name: string) =>
		schema
			.find(own)
			?.columns.find(
				(one) => one.name.toLowerCase() === name.toLowerCase(),
			)?.name ?? name;

	return drawDatabase(tables, {
		...rest,
		indexes: rest.indexes.map((index) => ({
			...index,
			columns: index.columns.map((column) =>
				column.isExpression
					? column
					: { text: written(index, column.text) },
			),
		})),
		keys: rest.keys.map((key) => ({
			...key,
			columns: key.columns.map((name) => written(key, name)),
			toColumns: key.toColumns.map((name) =>
				written({ schema: key.toSchema, table: key.toTable }, name),
			),
		})),
	});
};
