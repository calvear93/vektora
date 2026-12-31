import { StringStream } from '@codemirror/language';
import { describe, expect, test } from 'vitest';
import routineText from './fixtures/ClinicLog.mac?raw';
import classText from './fixtures/Visit.cls?raw';
import { objectscript, type ObjectScriptState } from './objectscript.mode.ts';

/** Each token of a text with its style, a line at a time: what has none is left out. */
const read = (text: string) => {
	const state = objectscript.startState!(4) as ObjectScriptState;

	return text.split(/\r?\n/u).map((line) => {
		const tokens: Array<[text: string, style: string]> = [];
		const stream = new StringStream(line, 4, 4);

		while (!stream.eol()) {
			const style = objectscript.token(stream, state);

			expect(stream.pos, line).toBeGreaterThan(stream.start);
			if (style) tokens.push([stream.current(), style]);
			stream.start = stream.pos;
		}

		return tokens;
	});
};

/** The tokens of the code of one line of a routine. */
const code = (line: string) => read(`x ;\n\t${line}`)[1];
const styled = (line: string, style: string) =>
	code(line)
		.filter(([, other]) => other === style)
		.map(([text]) => text);

/** The name a label, or a method, is given where it is written. */
const DEFINED = 'variableName.function.definition';

describe('the code of ObjectScript', () => {
	test('a command is one only where a statement begins', () => {
		expect(styled('s s=1 w s', 'keyword')).toStrictEqual(['s', 'w']);
		expect(styled('SET set = 1 Write set', 'keyword')).toStrictEqual([
			'SET',
			'Write',
		]);
		expect(styled('q:x=1  w "y"', 'keyword')).toStrictEqual(['q', 'w']);
		expect(styled('if x = 1 set y = 2', 'keyword')).toStrictEqual([
			'if',
			'set',
		]);
		expect(styled('else  quit', 'keyword')).toStrictEqual(['else', 'quit']);
		expect(
			styled('for i=1:1:10 { set a(i, s) = i }', 'keyword'),
		).toStrictEqual(['for', 'set']);
		expect(styled('while (x < 3) { do x }', 'keyword')).toStrictEqual([
			'while',
			'do',
		]);
	});

	test('functions, macros, globals and members are told apart', () => {
		// the ones of the language: a function when it is given something
		expect(
			styled(
				's x=$piece(y,",") w $horolog d $$go^R(1)',
				'variableName.function.standard',
			),
		).toStrictEqual(['$piece']);
		expect(
			styled('s x=$piece(y,",") w $horolog', 'variableName.standard'),
		).toStrictEqual(['$horolog']);
		expect(
			styled('quit $$go^R(1) + $$$OK', 'variableName.function'),
		).toStrictEqual(['$$go', '^R']);
		expect(styled('quit $$$OK', 'macroName')).toStrictEqual(['$$$OK']);
		expect(
			styled(
				'set ^A(1)=^||B, ^%SYS("x")=1, ^|"NS"|C=2',
				'variableName.special',
			),
		).toStrictEqual(['^A', '^||B', '^%SYS', '^|"NS"|C']);
		expect(
			styled('do ##class(My.App).Run(.x, ..Name)', 'className'),
		).toStrictEqual(['My.App']);
		expect(
			styled('do ##class(My.App).Run(.x, ..Name)', 'propertyName'),
		).toStrictEqual(['..Name']);
		expect(
			styled('do ..Save().Run(.x)', 'propertyName.function'),
		).toStrictEqual(['..Save', '.Run']);
		// a parameter of the class never changes
		expect(
			styled('set x = ..#MAXROWS + ..Count', 'propertyName.constant'),
		).toStrictEqual(['..#MAXROWS']);
	});

	test('what a command goes to is a function, and not a variable', () => {
		expect(
			styled('do trim, last^R(x)  goto end', 'variableName.function'),
		).toStrictEqual(['trim', 'last', '^R', 'end']);
		expect(
			styled('do ^Routine  job ^Other', 'variableName.function'),
		).toStrictEqual(['^Routine', '^Other']);
		expect(
			styled('do:ok trim  do obj.Run(y)', 'variableName'),
		).toStrictEqual(['ok', 'obj', 'y']);
		expect(styled('set ^G = 1', 'variableName.special')).toStrictEqual([
			'^G',
		]);
	});

	test('a declaration names its variables and their type', () => {
		expect(
			code('#dim as, b As list Of %String = ""').map(([text, style]) => [
				text.trim(),
				style,
			]),
		).toStrictEqual([
			['#dim', 'keyword'],
			['as', 'variableName'],
			[',', 'punctuation'],
			['b', 'variableName'],
			['As', 'keyword'],
			['list', 'keyword'],
			['Of', 'keyword'],
			['%String', 'typeName'],
			['=', 'operator'],
			['""', 'string'],
		]);
		expect(code('#define LIMIT 100')).toStrictEqual([
			['#define ', 'meta'],
			['LIMIT', 'macroName.definition'],
			['100', 'number'],
		]);
		expect(code('#include %occErrors')).toStrictEqual([
			['#include', 'meta'],
			['%occErrors', 'className'],
		]);
	});

	test('strings double their quotes, and comments end the line', () => {
		expect(code('w "a ""b"" ; c" ; "d"')).toStrictEqual([
			['w', 'keyword'],
			['"a ""b"" ; c"', 'string'],
			['; "d"', 'comment'],
		]);
		expect(styled('w "open', 'invalid')).toStrictEqual(['"open']);
		expect(
			read('x ;\n\t/* one\n\ttwo */ s a=1')[2].map(([text]) => text),
		).toStrictEqual(['\ttwo */', 's', 'a', '=', '1']);
		for (const comment of ['// a', '#; a', '##; a', '; a'])
			expect(code(`w 1 ${comment}`).at(-1)).toStrictEqual([
				comment,
				'comment',
			]);
	});

	test('the SQL between its parentheses is SQL', () => {
		const tokens = code('&sql(SELECT Max(ID) INTO :x FROM T) set y=1');

		expect(tokens[0]).toStrictEqual(['&sql', 'keyword']);
		expect(
			tokens.filter(([, style]) => style === 'keyword').map(([t]) => t),
		).toStrictEqual(['&sql', 'SELECT', 'INTO', 'FROM', 'set']);
		// what the code gives to it and takes from it is of the code
		expect(
			styled(
				"&sql(SELECT A INTO :x, :..Name FROM T WHERE B = ':no')",
				'variableName',
			),
		).toStrictEqual([':x', ':..Name']);
	});

	test('what is written for the browser ends at its `>`', () => {
		const page = code('&html<<b class="x">hi</b>> set y=1');
		const of = (style: string) =>
			page.filter(([, other]) => other === style).map(([text]) => text);

		expect(of('keyword')).toStrictEqual(['&html<', '>', 'set']);
		expect(of('tag')).toStrictEqual(['b', 'b']);
		expect(of('string')).toStrictEqual(['"x"']);
		expect(
			code('&js<if (a <= 2) { alert("x"); }> w 1')
				.filter(([, style]) => style === 'keyword')
				.map(([text]) => text),
		).toStrictEqual(['&js<', 'if', '>', 'w']);
		// over several lines, the code goes on after it
		expect(
			read('x ;\n\t&html<<p>\n\tone > two\n\tset y=1')[3][0],
		).toStrictEqual(['set', 'keyword']);
	});

	test('labels are at the first column, points are levels', () => {
		const lines = read(
			'a ;\ntrim(x) public\n\tq\n\t;\n\tf  s x=1 d\n\t. . s y=1',
		);

		const [loop, level] = lines.slice(4);

		// a label is named where it is, with what it takes
		expect(lines[1]).toStrictEqual([
			['trim', DEFINED],
			['(', 'bracket'],
			['x', 'variableName.definition'],
			[')', 'bracket'],
			['public', 'modifier'],
		]);
		expect(loop.map(([text]) => text)).toContain('f');
		expect(level.slice(0, 3)).toStrictEqual([
			['.', 'meta'],
			['.', 'meta'],
			['s', 'keyword'],
		]);
	});
});

describe('a file of ObjectScript', () => {
	const lines = read(classText);
	const source = classText.split(/\r?\n/u);
	const at = (start: string) =>
		lines[source.findIndex((line) => line.trimStart().startsWith(start))];

	test('a class has its members, their types and their options', () => {
		expect(at('/// A visit')[0][1]).toBe('docComment');
		expect(at('Include ')).toStrictEqual([
			['Include', 'keyword'],
			['%occStatus', 'typeName'],
		]);
		expect(at('Import ')).toStrictEqual(
			expect.arrayContaining([
				['Clinic.Data', 'typeName'],
				['Clinic.Util', 'typeName'],
			]),
		);
		expect(at('Class ')).toStrictEqual(
			expect.arrayContaining([
				['Class', 'keyword'],
				['Clinic.Visit', 'className.definition'],
				['Extends', 'keyword'],
				['%Persistent', 'typeName'],
				['%JSON.Adaptor', 'typeName'],
				['ClassType', 'attributeName'],
				// what an option is given
				['persistent', 'atom'],
				['SqlTableName', 'attributeName'],
				['Visit', 'atom'],
			]),
		);
		expect(at('Property Code')).toStrictEqual(
			expect.arrayContaining([
				['Code', 'propertyName.definition'],
				['As', 'keyword'],
				['%String', 'typeName'],
				['Required', 'attributeName'],
				// and what its type is
				['MAXLEN', 'attributeName'],
				['20', 'number'],
			]),
		);
		expect(at('Property Tags')).toStrictEqual(
			expect.arrayContaining([
				['list', 'keyword'],
				['Of', 'keyword'],
				['%String', 'typeName'],
			]),
		);
		expect(at('Parameter MAXROWS')).toStrictEqual(
			expect.arrayContaining([
				['MAXROWS', 'propertyName.constant.definition'],
				['INTEGER', 'typeName'],
				['500', 'number'],
			]),
		);
		expect(at('Index CodeIndex')).toStrictEqual(
			expect.arrayContaining([
				['CodeIndex', 'propertyName.definition'],
				['On', 'keyword'],
				['Code', 'propertyName'],
				['Unique', 'attributeName'],
			]),
		);
		expect(at('Method Close')).toStrictEqual(
			expect.arrayContaining([
				['Close', DEFINED],
				['Output', 'keyword'],
				['%Integer', 'typeName'],
				['%Status', 'typeName'],
				['pReason', 'variableName.definition'],
				['"done"', 'string'],
				['pCount', 'variableName.definition'],
			]),
		);
	});

	test('the code an option is given is code', () => {
		expect(at('Property Started')).toStrictEqual(
			expect.arrayContaining([
				['InitialExpression', 'attributeName'],
				['$ZDATETIME', 'variableName.function.standard'],
				['$HOROLOG', 'variableName.standard'],
				['3', 'number'],
			]),
		);
		// and the member ends where it did
		expect(at('Property Started').at(-1)).toStrictEqual([
			';',
			'punctuation',
		]);
		expect(at('Property Patient')[0]).toStrictEqual([
			'Property',
			'keyword',
		]);
	});

	test('the code of a method has its parts', () => {
		expect(at('#dim tNote')).toStrictEqual(
			expect.arrayContaining([
				['As', 'keyword'],
				['Clinic.Note', 'typeName'],
				['..Notes', 'propertyName'],
				['.GetAt', 'propertyName.function'],
			]),
		);
		expect(at('write:pCount')).toStrictEqual(
			expect.arrayContaining([
				['..#MAXROWS', 'propertyName.constant'],
				['$zdatetime', 'variableName.function.standard'],
				['$horolog', 'variableName.standard'],
			]),
		);
		expect(at('throw:SQLCODE')).toStrictEqual(
			expect.arrayContaining([
				['##class', 'keyword'],
				['%Exception.SQL', 'className'],
				['.CreateFromSQLCODE', 'propertyName.function'],
			]),
		);
		expect(at('&sql(')).toStrictEqual(
			expect.arrayContaining([
				[':pCount', 'variableName'],
				[':code', 'variableName'],
				['WHERE', 'keyword'],
			]),
		);
		expect(at('&html<').map(([, style]) => style)).toContain('tag');
		expect(at('do log^ClinicLog')).toStrictEqual(
			expect.arrayContaining([
				['log', 'variableName.function'],
				['^ClinicLog', 'variableName.function'],
			]),
		);
		expect(at('quit:pCount?1.3N')).toStrictEqual(
			expect.arrayContaining([['?1.3N', 'regexp']]),
		);
		expect(lines.flat().filter(([, s]) => s === 'invalid')).toHaveLength(0);
	});

	test('each body is read in its language', () => {
		expect(at('return len')[0]).toStrictEqual(['return', 'keyword']);
		expect(at('# how many')[0][1]).toBe('comment');
		expect(at('SELECT ID')[0]).toStrictEqual(['SELECT', 'keyword']);
		expect(at('"open"').map(([, style]) => style)).toContain('atom');
		expect(at('<MsgMap').map(([, style]) => style)).toContain('tag');
		expect(at('<Data name').map(([, style]) => style)).toContain('tag');
		// what runs in the browser is JavaScript
		expect(at('alert(pText')).toStrictEqual(
			expect.arrayContaining([['1', 'number']]),
		);
	});

	test('after each body, what follows is of the class again', () => {
		for (const member of [
			'ClassMethod Today',
			'ClientMethod show',
			'Query Open',
			'XData Schema',
			'XData Messages',
			'Storage Default',
		])
			expect(at(member)[0], member).toStrictEqual([
				member.split(' ')[0],
				'keyword',
			]);
	});

	test('a routine is code from its first line', () => {
		const routine = read(routineText);
		const texts = routineText.split(/\r?\n/u);
		const from = (start: string) =>
			routine[texts.findIndex((line) => line.startsWith(start))];

		expect(routine[0][0]).toStrictEqual(['ClinicLog', DEFINED]);
		expect(routine[1]).toStrictEqual([
			['#include', 'meta'],
			['%occErrors', 'className'],
		]);
		expect(routine[5]).toStrictEqual([
			['log', DEFINED],
			['(', 'bracket'],
			['what', 'variableName.definition'],
			[',', 'punctuation'],
			['count', 'variableName.definition'],
			[')', 'bracket'],
			['public', 'modifier'],
			['{', 'bracket'],
		]);
		expect(from('\t\tdo trim')).toStrictEqual([
			['do', 'keyword'],
			['trim', 'variableName.function'],
		]);
		expect(from('\tdo ^ClinicLog')).toStrictEqual([
			['do', 'keyword'],
			['^ClinicLog', 'variableName.function'],
		]);
		expect(from('show(text)')).toStrictEqual(
			expect.arrayContaining([['private', 'modifier']]),
		);
		expect(routine.flat().filter(([, s]) => s === 'invalid')).toHaveLength(
			0,
		);
	});

	test('the line that names a routine in its file is not code', () => {
		const [head, first] = read(
			'ROUTINE ClinicLog [Type=MAC]\nClinicLog ; notes\n\tquit',
		);

		expect(head).toStrictEqual([
			['ROUTINE', 'keyword'],
			['ClinicLog', 'className.definition'],
			['[', 'bracket'],
			['Type', 'attributeName'],
			['=', 'operator'],
			['MAC', 'atom'],
			[']', 'bracket'],
		]);
		expect(first[0]).toStrictEqual(['ClinicLog', DEFINED]);
	});
});
