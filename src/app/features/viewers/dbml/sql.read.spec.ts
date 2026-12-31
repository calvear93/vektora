import { describe, expect, test } from 'vitest';
import { parseDbml, problemsOf } from './dbml.parse.ts';
import { SQL_DIALECTS, toSql } from './dbml.sql.ts';
import { drawSql } from './sql.read.ts';

const read = (sql: string) => {
	const { extension, text } = drawSql(sql);

	expect(problemsOf(text, true)).toStrictEqual([]);

	const schema = parseDbml(text, true);

	return {
		...schema,
		extension,
		text,
		of: (id: string) => schema.tables.find((table) => table.id === id),
	};
};

const POSTGRES = `-- a dump; with a mark
SET statement_timeout = 0;
CREATE TYPE sales.state AS ENUM ('open', 'it''s closed');
CREATE DOMAIN sales.rut AS character varying(12) CHECK (VALUE <> '');
CREATE SEQUENCE sales.folio START WITH 100 INCREMENT BY 5;
CREATE TABLE sales.bills (
    id bigint NOT NULL,
    year integer NOT NULL,
    state sales.state DEFAULT 'open'::sales.state NOT NULL,
    total numeric(12,2) DEFAULT 0 CHECK (total >= 0),
    made_at timestamp with time zone DEFAULT now(),
    tags text[],
    "Odd name" character varying(20),
    CONSTRAINT positive CHECK ((total > (0)::numeric))
);
COMMENT ON TABLE sales.bills IS 'What is owed';
COMMENT ON COLUMN sales.bills.total IS 'With its tax; always';
CREATE TABLE sales.lines (id serial PRIMARY KEY, bill bigint, bill_year int, qty int);
ALTER TABLE ONLY sales.bills ALTER COLUMN id SET DEFAULT nextval('sales.bills_id_seq'::regclass);
ALTER TABLE ONLY sales.bills
    ADD CONSTRAINT bills_pkey PRIMARY KEY (year, id);
ALTER TABLE ONLY sales.lines
    ADD CONSTRAINT lines_fk FOREIGN KEY (bill_year, bill) REFERENCES sales.bills(year, id) ON UPDATE SET NULL ON DELETE CASCADE;
CREATE UNIQUE INDEX bills_total ON sales.bills USING btree (total DESC, state);
CREATE INDEX bills_lower ON sales.bills USING btree (lower(("Odd name")::text));
CREATE OR REPLACE VIEW sales.open_bills AS
 SELECT id, total FROM sales.bills WHERE state = 'open';
CREATE FUNCTION sales.total(bill bigint, OUT amount numeric) RETURNS numeric
    LANGUAGE plpgsql AS $_$ BEGIN amount := 1; RETURN; END; $_$;
CREATE TRIGGER told AFTER INSERT OR UPDATE OF total ON sales.bills FOR EACH ROW EXECUTE FUNCTION sales.told();
INSERT INTO sales.lines VALUES (1, 2, 3, 4);
GRANT SELECT ON sales.bills TO someone;
`;

const SERVER = `USE [shop]
GO
SET ANSI_NULLS ON
GO
CREATE TABLE [dbo].[Bill](
	[Id] [int] IDENTITY(1,1) NOT NULL,
	[Name] [nvarchar](50) NULL,
	[Total] [decimal](12, 2) NOT NULL,
	[Key] [varchar](max) NULL,
 CONSTRAINT [PK_Bill] PRIMARY KEY CLUSTERED ([Id] ASC) WITH (PAD_INDEX = OFF) ON [PRIMARY]
) ON [PRIMARY]
GO
CREATE TABLE [dbo].[Line]([Id] [int] NOT NULL PRIMARY KEY, [BillId] [int] NOT NULL)
GO
ALTER TABLE [dbo].[Bill] ADD  CONSTRAINT [DF_Total]  DEFAULT ((0)) FOR [Total]
GO
ALTER TABLE [dbo].[Line]  WITH CHECK ADD  CONSTRAINT [FK_Line] FOREIGN KEY([billid])
REFERENCES [dbo].[Bill] ([id]) ON DELETE CASCADE
GO
ALTER TABLE [dbo].[Line] CHECK CONSTRAINT [FK_Line]
GO
CREATE NONCLUSTERED INDEX [IX_Name] ON [dbo].[Bill] ([Name] ASC) INCLUDE([Total])
GO
CREATE PROCEDURE [dbo].[CloseMonth] @month date, @total decimal(12, 2) OUTPUT
AS
SET NOCOUNT ON;
SELECT @total = SUM(Total) FROM dbo.Bill;
GO
CREATE TRIGGER [dbo].[Told] ON [dbo].[Bill] INSTEAD OF DELETE, UPDATE AS SELECT 1;
GO 3
`;

const MYSQL = `/*!40101 SET NAMES utf8 */;
DROP TABLE IF EXISTS \`bill\`;
CREATE TABLE \`bill\` (
  \`id\` int unsigned NOT NULL AUTO_INCREMENT COMMENT 'It''s the "one"',
  \`kind\` enum('a','b') CHARACTER SET utf8 NOT NULL DEFAULT 'a',
  \`email\` varchar(80) COLLATE utf8_bin DEFAULT NULL,
  key varchar(20),
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`by_email\` (\`email\`(10)),
  UNIQUE (kind),
  KEY \`by_kind\` (\`kind\`,\`email\`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='The bills';
CREATE TABLE line (bill_id int unsigned REFERENCES bill (id) ON DELETE SET NULL, n int,
  FOREIGN KEY fk (bill_id) REFERENCES bill (id));
DELIMITER //
CREATE DEFINER=\`root\`@\`localhost\` PROCEDURE close_it(IN a int, INOUT b varchar(20))
BEGIN
  IF a = 1 THEN SELECT 1; END IF;
  SELECT CASE a WHEN 1 THEN 2 END;
END //
DELIMITER ;
CREATE TABLE after_it (id int PRIMARY KEY);
`;

describe('PostgreSQL', () => {
	test('what a dump makes, and nothing of the rest of it', () => {
		const schema = read(POSTGRES);

		expect(schema.extension).toBe('vdbml');
		expect(schema.tables.map(({ id }) => id).toSorted()).toStrictEqual(
			[
				'function:sales.total',
				'sales.bills',
				'sales.lines',
				'enum:sales.state',
				'sequence:sales.folio',
				'trigger:sales.told',
				'type:sales.rut',
				'view:sales.open_bills',
			].toSorted(),
		);
	});

	test('columns, with what is said of them somewhere else', () => {
		const table = read(POSTGRES).of('sales.bills')!;

		expect(table.note).toBe('What is owed');
		expect(table.columns).toMatchObject([
			{ isIncrement: true, isPrimary: true, name: 'id', type: 'bigint' },
			{ isPrimary: true, name: 'year' },
			{ enum: 'enum:sales.state', isNotNull: true, name: 'state' },
			{
				default: '0',
				name: 'total',
				note: 'With its tax; always',
				type: 'numeric(12,2)',
			},
			{ default: '`now()`', type: 'timestamp with time zone' },
			{ name: 'tags', type: 'text[]' },
			{ name: 'Odd name', type: 'character varying(20)' },
		]);
		expect(table.indexes).toMatchObject([
			{
				columns: ['total', 'state'],
				isUnique: true,
				name: 'bills_total',
			},
			{ columns: ['`lower(("Odd name")::text)`'], name: 'bills_lower' },
		]);
	});

	test('a key of two columns, and its rules', () => {
		expect(
			read(POSTGRES).refs.filter(({ isSoft }) => !isSoft),
		).toMatchObject([
			{
				from: { column: 'bill_year', table: 'sales.lines' },
				onDelete: 'cascade',
				onUpdate: 'set null',
				to: { column: 'year', table: 'sales.bills' },
			},
			{ from: { column: 'bill' }, to: { column: 'id' } },
		]);
	});

	test('views and routines, with their code', () => {
		const schema = read(POSTGRES);

		expect(schema.of('view:sales.open_bills')?.body).toBe(
			"SELECT id, total FROM sales.bills WHERE state = 'open'",
		);
		expect(schema.of('function:sales.total')).toMatchObject({
			columns: [
				{ direction: 'in', name: 'bill', type: 'bigint' },
				{ direction: 'out', name: 'amount', type: 'numeric' },
				{ direction: 'returns', type: 'numeric' },
			],
		});
		expect(schema.of('function:sales.total')?.body).toMatch(
			/^CREATE FUNCTION[\s\S]*RETURN; END; \$_\$$/u,
		);
		expect(schema.of('trigger:sales.told')).toMatchObject({
			columns: [{ name: 'after insert, update' }],
			uses: ['sales.bills'],
		});
	});
});

describe('SQL Server', () => {
	test('what its tools write', () => {
		const schema = read(SERVER);

		expect(schema.of('Bill')?.columns).toMatchObject([
			{ isIncrement: true, isPrimary: true, name: 'Id', type: 'int' },
			{ isNotNull: false, name: 'Name', type: 'nvarchar(50)' },
			{ default: '`((0))`', name: 'Total', type: 'decimal(12,2)' },
			{ name: 'Key', type: 'varchar(max)' },
		]);
		// the columns are the ones of the tables, however they were written
		expect(schema.refs[0]).toMatchObject({
			from: { column: 'BillId', table: 'Line' },
			onDelete: 'cascade',
			to: { column: 'Id', table: 'Bill' },
		});
		expect(schema.of('Bill')?.indexes).toMatchObject([
			{ columns: ['Name'], name: 'IX_Name' },
		]);
	});

	test('a procedure goes to its GO, whatever it has inside', () => {
		const schema = read(SERVER);

		expect(schema.of('procedure:CloseMonth')).toMatchObject({
			columns: [
				{ direction: 'in', name: 'month', type: 'date' },
				{ direction: 'out', name: 'total', type: 'decimal(12,2)' },
			],
		});
		expect(schema.of('procedure:CloseMonth')?.body).toContain('SUM(Total)');
		expect(schema.of('trigger:Told')?.columns[0]?.name).toBe(
			'instead of delete, update',
		);
	});
});

describe('MySQL', () => {
	test('what a dump makes', () => {
		const schema = read(MYSQL);
		const table = schema.of('bill')!;

		expect(table.note).toBe('The bills');
		expect(table.columns).toMatchObject([
			{
				isIncrement: true,
				isPrimary: true,
				name: 'id',
				note: 'It\'s the "one"',
				type: 'int unsigned',
			},
			{ default: "'a'", isUnique: true, type: "enum('a','b')" },
			{ name: 'email', type: 'varchar(80)' },
			{ name: 'key', type: 'varchar(20)' },
		]);
		expect(table.indexes).toMatchObject([
			{ columns: ['email'], isUnique: true, name: 'by_email' },
			{ columns: ['kind', 'email'], name: 'by_kind' },
		]);
		expect(schema.of('after_it')).toBeDefined();
	});

	test('a block with others inside is one statement', () => {
		const schema = read(MYSQL);

		expect(schema.of('procedure:close_it')?.columns).toMatchObject([
			{ direction: 'in', name: 'a' },
			{ direction: 'inout', name: 'b', type: 'varchar(20)' },
		]);
		expect(schema.of('procedure:close_it')?.body).toMatch(/END$/u);
	});

	test('the same key said twice is one', () => {
		expect(read(MYSQL).refs).toHaveLength(1);
	});
});

test('without a mark, a routine ends at its last END', () => {
	const schema = read(`CREATE PROCEDURE a() BEGIN
  IF 1 THEN SELECT 1; END IF;
  BEGIN SELECT 2; END;
END;
CREATE TABLE b (id int);`);

	expect(schema.tables.map(({ id }) => id)).toStrictEqual([
		'b',
		'procedure:a',
	]);
});

test('what makes nothing gives nothing', () => {
	expect(
		drawSql("SELECT 1; INSERT INTO a VALUES ('CREATE TABLE b (c int)')"),
	).toStrictEqual({
		extension: 'dbml',
		loose: [],
		text: '',
	});
	expect(drawSql("CREATE TABLE a (b text DEFAULT 'it").extension).toBe(
		'dbml',
	);
});

test.each(SQL_DIALECTS)('what is written for %s is read back', (dialect) => {
	const first = parseDbml(drawSql(POSTGRES).text, true);
	const second = parseDbml(drawSql(toSql(first, dialect)).text, true);
	const tables = (schema: typeof first) =>
		schema.tables
			.filter(({ kind }) => kind === undefined)
			.map(({ columns, id, indexes }) => ({
				columns: columns.map(({ isPrimary, name }) => [
					name,
					isPrimary,
				]),
				id,
				indexes: indexes?.map(({ columns: list }) => list.length),
			}));

	expect(tables(second)).toStrictEqual(tables(first));
	expect(second.refs.filter(({ isSoft }) => !isSoft)).toHaveLength(2);
});
