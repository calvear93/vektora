import { describe, expect, test } from 'vitest';
import { parseDbml, problemsOf } from './dbml.parse.ts';
import {
	countOwn,
	fromPlainDbml,
	readVdbml,
	toPlainDbml,
} from './vdbml.model.ts';

const TEXT = `// a comment that stays
Tag billing [color: #ff8800]

Table sales.bills [tags: [billing, "by night"], headercolor: #2e62c9] {
  id bigint [pk]
  client_id bigint [ref: > sales.clients.id, animate: true]
  rut sales.rut
}

Table sales.clients [headercolor: #2e62c9, tags: [main]] {
  id bigint [pk]
}

Table alone [tags: [main]] {
  id int
}

// about the procedure
Procedure sales.close_month [tags: [billing], color: #7a56c8, animate: true] {
  // the month
  in period date
  out total decimal(12,2)
  uses: [sales.bills]
  note: 'once a month'

  body: \`\`\`sql
    UPDATE sales.bills -- it isn't a string
      SET closed = 1 /* } */
  \`\`\`
}
// not of it

Type sales.rut { base: varchar(12) }

Function sales.f {
  in a int
  returns decimal(10,2)
}

Sequence sales.folio {
  start: 100
}

Ref: alone.id > sales.bills.id [delete: cascade, animate: true]
`;

const of = (text: string, id: string, isExtended = true) =>
	parseDbml(text, isExtended).tables.find((one) => one.id === id);

describe('reading', () => {
	test('what is of DBML is where it was, and is right', () => {
		const { plain } = readVdbml(TEXT, true);

		expect(plain).toHaveLength(TEXT.length);
		expect(plain.split('\n')).toHaveLength(TEXT.split('\n').length);
		expect(problemsOf(TEXT, true)).toStrictEqual([]);
		// and in a plain file it is what it was: words it does not have
		expect(problemsOf(TEXT)).not.toStrictEqual([]);
	});

	test('a routine, with its parts', () => {
		expect(of(TEXT, 'procedure:sales.close_month')).toMatchObject({
			body: "UPDATE sales.bills -- it isn't a string\n  SET closed = 1 /* } */",
			color: '#7a56c8',
			endLine: 30,
			isAnimated: true,
			line: 19,
			name: 'sales.close_month',
			note: 'once a month',
			tags: ['billing'],
			uses: ['sales.bills'],
			columns: [
				{ direction: 'in', name: 'period', type: 'date' },
				{ direction: 'out', name: 'total', type: 'decimal(12,2)' },
			],
		});
		expect(of(TEXT, 'function:sales.f')?.columns.at(-1)).toMatchObject({
			direction: 'returns',
			type: 'decimal(10,2)',
		});
		expect(of(TEXT, 'sequence:sales.folio')?.columns).toMatchObject([
			{ isField: true, name: 'start', type: '100' },
		]);
	});

	test('its tags, what flows and what is tied', () => {
		const { refs, tables, tags } = parseDbml(TEXT, true);

		expect(tags).toStrictEqual({ billing: '#ff8800' });
		expect(
			tables.flatMap((table) =>
				table.tags ? [[table.id, table.tags]] : [],
			),
		).toStrictEqual([
			['sales.bills', ['billing', 'by night']],
			['sales.clients', ['main']],
			['alone', ['main']],
			['procedure:sales.close_month', ['billing']],
		]);
		expect(
			refs
				.filter(({ isAnimated }) => isAnimated)
				.map(({ from, to }) => `${from.table}>${to.table}`)
				.toSorted(),
		).toStrictEqual([
			'alone>sales.bills',
			'procedure:sales.close_month>sales.bills',
			'sales.clients>sales.bills',
		]);
		expect(refs).toContainEqual({
			from: { column: 'rut', table: 'sales.bills' },
			isSoft: true,
			kind: 'n-1',
			to: { column: '', table: 'type:sales.rut' },
		});
	});

	test('a problem is told where it is written', () => {
		const wrong = TEXT.replace('id bigint [pk]', 'id bigint [what]');

		expect(problemsOf(wrong, true)[0]?.from).toBe(wrong.indexOf('what'));
	});

	test('a table or a column may have the name of one of its words', () => {
		const text =
			'Table view {\n  type int\n  trigger int\n}\nTable Function as F {\n  id int\n}\n';

		expect(problemsOf(text, true)).toStrictEqual([]);
		expect(readVdbml(text, true).boxes).toStrictEqual([]);
	});

	test('a block that nobody closed does not hold the reading', () => {
		for (const text of [
			'View',
			'View a',
			'View a {',
			'View a [',
			'View a { b: ```sql',
			"Procedure a { in 'x",
			'Tag',
			'Table a [tags: [',
		])
			expect(readVdbml(text, true).plain).toHaveLength(text.length);
	});
});

describe('as a plain DBML', () => {
	test('left in comments, any program reads it, and it comes back whole', () => {
		for (const text of [TEXT, TEXT.replaceAll('\n', '\r\n')]) {
			const plain = toPlainDbml(text, 'comment');

			expect(problemsOf(plain)).toStrictEqual([]);
			expect(plain).toContain('// Procedure sales.close_month');
			expect(plain).toContain('\n// not of it');
			expect(fromPlainDbml(plain)).toBe(text);
		}
	});

	test('what is in its comments is on the diagram', () => {
		const plain = toPlainDbml(TEXT, 'comment');
		const read = parseDbml(plain);

		expect(read.tables.map(({ id }) => id).toSorted()).toStrictEqual(
			parseDbml(TEXT, true)
				.tables.map(({ id }) => id)
				.toSorted(),
		);
		expect(of(plain, 'sales.bills', false)?.tags).toStrictEqual([
			'billing',
			'by night',
		]);
		expect(of(plain, 'procedure:sales.close_month', false)?.body).toBe(
			of(TEXT, 'procedure:sales.close_month')?.body,
		);
	});

	test('taken out, nothing of it is left', () => {
		const plain = toPlainDbml(TEXT, 'drop');

		expect(problemsOf(plain)).toStrictEqual([]);
		expect(plain).toBe(`// a comment that stays

Table sales.bills [headercolor: #2e62c9] {
  id bigint [pk]
  client_id bigint [ref: > sales.clients.id]
  rut sales.rut
}

Table sales.clients [headercolor: #2e62c9] {
  id bigint [pk]
}

Table alone {
  id int
}

// about the procedure
// not of it

Ref: alone.id > sales.bills.id [delete: cascade]
`);
	});

	test('it is told how much of it there is', () => {
		expect(countOwn(readVdbml(TEXT, true))).toStrictEqual({
			animated: 3,
			boxes: 4,
			tagged: 5,
		});
	});
});
