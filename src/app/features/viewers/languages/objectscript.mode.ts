import { type StreamParser, type StringStream } from '@codemirror/language';
import { javascript, json } from '@codemirror/legacy-modes/mode/javascript';
import { python } from '@codemirror/legacy-modes/mode/python';
import { standardSQL } from '@codemirror/legacy-modes/mode/sql';
import { html, xml } from '@codemirror/legacy-modes/mode/xml';

/*
 * ObjectScript, the language of InterSystems IRIS. A file is a class (its members,
 * with code inside their braces) or a routine (code, with labels at the first column).
 *
 * In code, what a word is depends on where it is: `s` is the command `set` at the
 * start of a statement and a variable anywhere else. So the reader follows the
 * statements: a command, a space, what it takes, and a space before the next one.
 *
 * What it names each piece is what the themes colour (`viewers/syntax.parts.ts`): the
 * name a method or a label is given is a definition, `..Name` a property, `..#NAME` and
 * the values of the options a constant, `^Name` and `$horolog` special variables.
 */

/** Where in a file the reader is. */
export type Zone =
	/** Between the members of a class. */
	| 'class'
	/** Code: the body of a method, or a routine. */
	| 'code'
	/** The first lines of a member, until its body opens. */
	| 'header'
	/** A body in another language: SQL, XML, JSON, Python, JavaScript. */
	| 'other';

interface Inner {
	parser: StreamParser<unknown>;
	state: unknown;
}

export interface ObjectScriptState {
	/** Whether the last piece of a header was a type: its parameters may follow. */
	afterType: boolean;
	/** The command of the statement, in lower case; empty before there is one. */
	command: string;
	/** How many braces are open in the code. */
	depth: number;
	/** Whether the statement declares variables: `#dim x As %String`. */
	dim: boolean;
	/** Whether the line is the one that names a routine: `ROUTINE Name [Type=MAC]`. */
	head: boolean;
	/** In a comment of several lines. */
	inComment: boolean;
	/** How deep in the braces of the code of an option a header is: `{$horolog}`. */
	inline: number;
	inner: Inner | null;
	/** Whether the file is a class; not known until its first line with something. */
	isClass: boolean | null;
	/** Whether the line began with a label: `log(what) public {`. */
	label: boolean;
	/** What the options of the member say its language is. */
	language: string;
	/** How deep in the `< >` of `&html< >` or `&js< >` the text is. */
	markup: number;
	/** The member whose lines these are, in lower case. */
	member: string;
	/** What comes next in a header: the name of the member, a type, or anything. */
	next: 'any' | 'name' | 'type';
	/** How deep in `[ ]` a header is. */
	options: number;
	/** How deep in `( )` the code is, or a header. */
	parens: number;
	/** How deep in the parentheses of `&sql( )` the text is. */
	sql: number;
	/** What the statement expects: a command, what a command takes, or the next one. */
	stage: 'after' | 'argument' | 'command' | 'condition';
	/** Whether a header is in a list of types: `Extends (A, B)`. */
	typeList: boolean;
	/** How deep in the parameters of a type a header is: `%String(MAXLEN = 20)`. */
	typeParens: number;
	/** Whether what comes next is what an option was given: after its `=`. */
	value: boolean;
	/** Whether a type comes next in the code: after `##class(`. */
	wantsClass: boolean;
	/** Whether the name of a macro comes next: after `#define`. */
	wantsMacro: boolean;
	/** Whether a type comes next in a declaration: after the `As` of `#dim`. */
	wantsType: boolean;
	zone: Zone;
}

const words = (text: string) => new Set(text.split(/\s+/u).filter(Boolean));

/** The commands, with the short forms people write. */
const COMMANDS = words(`
	b break c close catch continue d do e else elseif f for g goto h halt hang
	i if j job k kill l lock m merge n new o open q quit r read ret return s set
	tc tcommit throw tro trollback try ts tstart u use v view w write while
	x xecute zb zbreak zi zinsert zk zkill zl zload zn znspace zp zprint zr zremove
	zs zsave zt ztrap zw zwrite zz zzdump zzwrite zsu
`);

/** The commands that are given a label, or a routine, to go to. */
const CALLS = words('d do g goto j job');

/** What can be in a class, by its first word. */
const MEMBERS = words(`
	class classmethod clientmethod foreignkey index method parameter projection
	property query relationship storage trigger xdata
`);

/** The members with a body of code. */
const WITH_CODE = words('classmethod clientmethod method trigger');

/** The members that are given what they take between parentheses. */
const WITH_FORMALS = words('classmethod clientmethod method query');

/** The members that name properties of their class after their own name. */
const OVER_PROPERTIES = words('foreignkey index');

/** What goes with the commands and is not one of them, in the first lines of a member. */
const HEADER_WORDS = words(
	'as byref byval extends include includegenerator import of on output references',
);

/** The commands that may have nothing between them and their block. */
const OPENS_BLOCK = words('catch d do e else f for try');

/** A line that begins a statement, whatever was open before it. */
const STARTS_AGAIN =
	/^(?:[\w%}]|\s+(?:do|for|if|kill|new|quit|return|set|try|while|write)(?::\S+)?\s+[\w"#$%(.^])/iu;

/** What begins the code of an option when it is statements, and not a value. */
const STATEMENT =
	/^\s*(?:[dfiknqsw]|do|for|if|kill|new|quit|set|write)(?::\S+)?\s/iu;

const NAME = /^%?[a-z\u0080-\uffff][\w\u0080-\uffff]*/iu;
const CLASS_NAME =
	/^%?[a-z\u0080-\uffff][\w\u0080-\uffff]*(?:\.%?[a-z\u0080-\uffff][\w\u0080-\uffff]*)*/iu;

/** A global, `^||one` that is only of the process, or the routine of a label. */
const GLOBAL = /^\^(?:\|[^|]*\|)?\$?%?[\w.]*/u;

/** `list Of %String`: the word before `Of` is no type. */
const COLLECTION = /^(?:array|list)$/u;

const startOf = (parser: StreamParser<unknown>): Inner => ({
	parser,
	state: parser.startState?.(4) ?? {},
});

/** How the readers of other languages are when they are in no string or comment. */
const baseOf = (parser: StreamParser<unknown>) =>
	(startOf(parser).state as { tokenize?: unknown }).tokenize;

const SQL_BASE = baseOf(standardSQL);
const HTML_TEXT = baseOf(html);
const SCRIPT_BASE = baseOf(javascript);

const isAt = ({ state }: Inner, base: unknown) =>
	(state as { tokenize?: unknown }).tokenize === base;

/** Reads a string, where a quote is written twice; it ends with its line. */
const readString = (stream: StringStream) => {
	const isWhole = Boolean(stream.match(/^"(?:[^"]|"")*"/u));

	if (!isWhole) stream.skipToEnd();

	return isWhole ? 'string' : 'invalid';
};

/** Reads on in a comment of several lines. */
const readBlock = (stream: StringStream, state: ObjectScriptState) => {
	if (stream.skipTo('*/')) {
		stream.match('*/');
		state.inComment = false;
	} else stream.skipToEnd();

	return 'comment';
};

/** Reads what is a comment in classes and in code; nothing when it is not one. */
const readComment = (stream: StringStream, state: ObjectScriptState) => {
	if (stream.match('/*')) {
		state.inComment = true;

		return readBlock(stream, state);
	}
	if (stream.match('///')) {
		stream.skipToEnd();

		return 'docComment';
	}
	if (stream.match('//')) {
		stream.skipToEnd();

		return 'comment';
	}

	return undefined;
};

const NUMBER = /^(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?/iu;

/** The language of the body of a member; nothing for the one of the app itself. */
const bodyOf = ({ language, member }: ObjectScriptState) => {
	if (member === 'query' || language === 'tsql' || language === 'ispl')
		return standardSQL;
	if (language === 'python') return python;
	// what runs in the browser is JavaScript unless it says otherwise
	if (
		language === 'javascript' ||
		(member === 'clientmethod' && language === '')
	)
		return javascript;

	return undefined;
};

/** Goes into the body of a member, by what the member is. */
const enterBody = (state: ObjectScriptState) => {
	const { language, member } = state;
	const other = bodyOf(state);

	state.options = 0;
	state.parens = 0;
	state.typeParens = 0;
	state.typeList = false;
	state.value = false;

	if (member === 'class') {
		state.zone = 'class';

		return;
	}

	if (
		!other &&
		WITH_CODE.has(member) &&
		(language === '' || language === 'objectscript' || language === 'cache')
	) {
		state.zone = 'code';
		state.depth = 0;
		state.stage = 'command';
		state.command = '';

		return;
	}

	state.zone = 'other';
	// XML or JSON: what it begins with says it
	state.inner = other ? startOf(other) : null;
};

/** Reads what begins with `$`: a function, a macro, a function of a routine. */
const readDollar = (stream: StringStream, state: ObjectScriptState) => {
	if (state.stage !== 'condition') state.stage = 'after';
	if (stream.match(/^\$\$\$%?[\w.]+/u)) return 'macroName';
	if (stream.match(/^\$\$%?\w*/u)) return 'variableName.function';
	if (stream.match(/^\$system(?:\.%?\w+)*/iu)) return 'typeName';
	// the ones of the language: a function when it is given something
	if (stream.match(/^\$\w+/u))
		return stream.peek() === '('
			? 'variableName.function.standard'
			: 'variableName.standard';

	stream.next();

	return null;
};

/** Reads what begins with `#`: a directive, `##class`, or an operator. */
const readHash = (stream: StringStream, state: ObjectScriptState) => {
	if (stream.match(/^##class/iu)) {
		state.wantsClass = true;

		return 'keyword';
	}
	if (
		stream.match(
			/^##(?:beginquote|continue|endquote|expression|function|lit|quote|safeexpression|sqlquery|stripq|super|this|unique)\b/iu,
		)
	)
		return 'keyword';

	const isStart = !stream.string.slice(0, stream.start).trim();

	if (isStart) {
		// `#define NAME value`
		if (
			stream.match(/^#(?:def1arg|define|ifdef|ifndef|ifundef|undef)\s+/iu)
		) {
			state.stage = 'after';
			state.wantsMacro = true;

			return 'meta';
		}
		if (stream.match(/^#dim\s+/iu)) {
			state.stage = 'argument';
			state.dim = true;

			return 'keyword';
		}
		// what is brought is named as a class is: `#include %occErrors`
		if (stream.match(/^#(?:import|include)\b/iu)) {
			state.stage = 'after';
			state.wantsClass = true;

			return 'meta';
		}
		if (stream.match(/^#\w+/u)) {
			state.stage = 'after';

			return 'meta';
		}
	}

	stream.next();

	return 'operator';
};

/** Reads a point: `..Member`, the member of an object, or a parameter by reference. */
const readPoint = (stream: StringStream, state: ObjectScriptState) => {
	const isMethod = () => stream.peek() === '(';
	const before = stream.string.charAt(stream.start - 1);

	if (state.stage === 'argument') state.stage = 'after';

	if (stream.match(/^\.\.?#?%?[a-z\u0080-\uffff][\w\u0080-\uffff]*/iu)) {
		const name = stream.current();

		// `..#NAME`, a parameter of the class: it never changes
		if (name.includes('#')) return 'propertyName.constant';
		// `.variable` hands a variable to be changed
		if (
			!name.startsWith('..') &&
			(before === '' || /[\s(,=]/u.test(before))
		)
			return 'variableName';

		return isMethod() ? 'propertyName.function' : 'propertyName';
	}

	stream.next();

	return 'punctuation';
};

/** Reads a space of the code: it may end a statement, or what a command waits for. */
const readSpace = (stream: StringStream, state: ObjectScriptState) => {
	const size = stream.pos - stream.start;

	if (state.parens > 0) return null;

	if (state.stage === 'after') {
		// before an operator, the statement goes on
		if (
			!/^(?:[!#&'*+,\-/<=>?[\\\]_|]|:(?!:))/u.test(
				stream.string.slice(stream.pos),
			)
		)
			state.stage = 'command';
	} else if (state.stage === 'condition')
		state.stage = size > 1 ? 'command' : 'argument';
	// two spaces after a command: it takes nothing
	else if (state.stage === 'argument' && size > 1) {
		const before = stream.string.slice(0, stream.start);

		if (/[A-Za-z]$/u.test(before)) state.stage = 'command';
	}

	return null;
};

/** Reads a name of the code: a command, a label, or a variable. */
const readWord = (
	stream: StringStream,
	state: ObjectScriptState,
	isFirst: boolean,
) => {
	const word = stream.current();
	const lower = word.toLowerCase();
	const rest = stream.string.slice(stream.pos);

	if (state.wantsMacro) {
		state.wantsMacro = false;

		return 'macroName.definition';
	}

	// `#dim list As %ListOfDataTypes`
	if (state.dim && lower === 'as' && state.stage !== 'argument') {
		state.wantsType = true;

		return 'keyword';
	}

	if (state.stage === 'command') {
		// what a label says of itself, after what it takes
		if (
			state.label &&
			state.command === '' &&
			!isFirst &&
			/^(?:methodimpl|private|public)$/u.test(lower)
		)
			return 'modifier';

		if (!isFirst && COMMANDS.has(lower)) {
			// a brace after one of these is a block, and not an object they are given
			if (OPENS_BLOCK.has(lower) && /^\s*\{/u.test(rest))
				state.stage = 'command';
			else state.stage = rest.startsWith(':') ? 'condition' : 'argument';

			state.command = lower;

			return 'keyword';
		}

		state.stage = 'after';

		// at the first column there is no command: it is a label, and it is named here
		if (isFirst) {
			state.label = true;

			return 'variableName.function.definition';
		}

		return 'variableName';
	}

	const isArgument = state.stage === 'argument';

	if (isArgument) state.stage = 'after';
	// what a label takes: `log(what, count)`
	if (state.label && state.command === '' && state.parens > 0)
		return 'variableName.definition';
	// `do label^Routine`
	if (rest.startsWith('^')) return 'variableName.function';
	// `do label`, `goto label`: a name alone is where to go, not a variable
	if (
		isArgument &&
		state.parens === 0 &&
		CALLS.has(state.command) &&
		!/^[.=]/u.test(rest)
	)
		return 'variableName.function';

	return 'variableName';
};

/** Reads the code of a method or of a routine. */
// eslint-disable-next-line complexity -- one case for each thing a line may have next
const readCode = (
	stream: StringStream,
	state: ObjectScriptState,
	isInline = false,
): null | string => {
	// in an option of a header nothing is at the first column: no label, no end
	const isFirst = !isInline && stream.sol();

	if (isFirst) {
		// a parenthesis that was left open goes on in the next line, unless that line
		// is plainly another statement: it is being written, or it is wrong
		if (state.parens === 0 || STARTS_AGAIN.test(stream.string)) {
			state.stage = 'command';
			state.parens = 0;
			state.command = '';
			state.label = false;
			state.dim = false;
			state.wantsClass = false;
			state.wantsType = false;
			state.wantsMacro = false;
		}

		// the body of a method closes at the first column
		if (state.isClass && stream.peek() === '}') {
			stream.next();
			state.zone = 'class';
			state.depth = 0;

			return 'bracket';
		}
	}

	if (stream.eatSpace()) return readSpace(stream, state);

	const next = stream.peek() ?? '';

	// the levels of the old way of making blocks: `. . set x=1`
	if (
		next === '.' &&
		!stream.string.slice(0, stream.start).replaceAll(/[\s.]/gu, '') &&
		stream.match(/^\.(?=[\s.]|[A-Za-z]\w*[\s:])/u)
	)
		return 'meta';

	const comment = readComment(stream, state);

	if (comment) return comment;

	if (next === ';' || stream.match(/^##?;/u, false)) {
		stream.skipToEnd();

		return 'comment';
	}
	if (next === '"') {
		if (state.stage === 'argument') state.stage = 'after';

		return readString(stream);
	}

	if (state.wantsClass && next !== '(') {
		state.wantsClass = false;
		if (stream.match(CLASS_NAME)) return 'className';
	}

	if (state.wantsType && stream.match(CLASS_NAME)) {
		const lower = stream.current().toLowerCase();

		if (
			lower === 'of' ||
			(COLLECTION.test(lower) &&
				/^\s+of\b/iu.test(stream.string.slice(stream.pos)))
		)
			return 'keyword';

		state.wantsType = false;
		state.stage = 'after';

		return 'typeName';
	}

	if (next === '{' || next === '}') {
		stream.next();
		// inside parentheses it is an object: `{"name": 1}`
		if (state.parens > 0 || (next === '{' && state.stage === 'argument')) {
			state.parens += next === '{' ? 1 : -1;
			if (state.parens === 0) state.stage = 'after';

			return 'bracket';
		}

		state.depth = Math.max(0, state.depth + (next === '{' ? 1 : -1));
		state.stage = 'command';
		state.command = '';

		return 'bracket';
	}
	if (next === '(' || next === ')') {
		stream.next();
		state.parens = Math.max(0, state.parens + (next === '(' ? 1 : -1));
		if (next === ')' && state.parens === 0 && state.stage !== 'condition')
			state.stage = 'after';

		return 'bracket';
	}

	if (stream.match(/^&sql(?=\()/iu)) {
		state.sql = 0;
		state.inner = startOf(standardSQL);

		return 'keyword';
	}

	// what is written for the browser, until its `>`
	if (stream.match(/^&(?:html|javascript|js)</iu)) {
		state.markup = 1;
		state.inner = startOf(
			/^&html/iu.test(stream.current()) ? html : javascript,
		);

		return 'keyword';
	}

	if (next === '$') return readDollar(stream, state);
	if (next === '#') return readHash(stream, state);

	if (stream.match(NUMBER)) {
		if (state.stage === 'argument') state.stage = 'after';

		return 'number';
	}
	if (next === '.') return readPoint(stream, state);

	if (stream.match(GLOBAL)) {
		const isRoutine =
			/[\w)]$/u.test(stream.string.slice(0, stream.start)) ||
			// `do ^Routine`
			(state.stage === 'argument' &&
				state.parens === 0 &&
				CALLS.has(state.command));

		if (state.stage !== 'condition') state.stage = 'after';

		return isRoutine ? 'variableName.function' : 'variableName.special';
	}

	if (stream.match(NAME)) return readWord(stream, state, isFirst);

	// a pattern: `?1.3N`, `?1"a".E`
	if (stream.match(/^\?(?:\d+(?:\.\d*)?|\.\d*)(?:[acelnpu]+|"[^"]*"|\()/iu))
		return 'regexp';

	if (
		stream.match(/^(?:&&|\|\||\*\*|\]\]|'?[<=>[\]]=?|[!%&'*+\-/:?@\\_|])/u)
	) {
		// what an operator joins is still to come
		if (state.stage === 'after' && next !== ':') state.stage = 'argument';

		return 'operator';
	}

	stream.next();
	if (next === ',' && state.parens === 0 && state.stage === 'after')
		state.stage = 'argument';

	return 'punctuation';
};

/** Reads the code an option of a header is given between braces: `{$horolog}`. */
const readInline = (stream: StringStream, state: ObjectScriptState) => {
	const next = stream.peek();

	if (next === '{' || next === '}') {
		stream.next();
		state.inline += next === '{' ? 1 : -1;
		// the header goes on: nothing of the code is left open in it
		if (state.inline === 0) state.parens = 0;

		return 'bracket';
	}

	return readCode(stream, state, true);
};

/** Reads a name of a header: the member, its name, a type, an option or what it takes. */
const readHeaderWord = (
	stream: StringStream,
	state: ObjectScriptState,
	isStart: boolean,
) => {
	const word = stream.current();
	const lower = word.toLowerCase();
	const rest = stream.string.slice(stream.pos);

	if (isStart && MEMBERS.has(lower)) {
		state.zone = 'header';
		state.member = lower;
		state.language = '';
		state.options = 0;
		state.parens = 0;
		state.typeParens = 0;
		state.typeList = false;
		state.value = false;
		state.next = 'name';

		return 'keyword';
	}

	if (state.wantsClass) {
		state.wantsClass = false;

		return 'className';
	}

	if (state.options > 0 || state.typeParens > 0) {
		// `Language = python`: what the body is written in
		const isLanguage = /language\s*=\s*$/iu.test(
			stream.string.slice(0, stream.start),
		);

		if (isLanguage) state.language = lower;
		if (state.options > 0 && lower === 'not' && !state.value)
			return 'keyword';

		// its name, and what it is given: `Cardinality = many`
		return state.value && !/^\s*=/u.test(rest) ? 'atom' : 'attributeName';
	}

	if (state.next === 'type' || state.typeList) {
		state.next = 'any';

		// `list Of %String`: the type is the one after
		if (COLLECTION.test(lower) && /^\s+of\b/iu.test(rest)) return 'keyword';

		state.afterType = true;

		return 'typeName';
	}

	if (HEADER_WORDS.has(lower) && state.next !== 'name') {
		if (
			/^(?:as|extends|import|include|includegenerator|of|references)$/u.test(
				lower,
			)
		)
			state.next = 'type';

		return 'keyword';
	}

	if (isStart && HEADER_WORDS.has(lower)) {
		state.next = 'type';

		return 'keyword';
	}

	if (state.next === 'name') {
		state.next = 'any';

		if (state.member === 'class') return 'className.definition';
		if (WITH_CODE.has(state.member) || state.member === 'query')
			return 'variableName.function.definition';

		// a parameter of a class is given once, and never changes
		return state.member === 'parameter'
			? 'propertyName.constant.definition'
			: 'propertyName.definition';
	}

	// what a method takes: `Close(pReason As %String)`
	if (state.parens > 0 && WITH_FORMALS.has(state.member))
		return 'variableName.definition';

	// `Index CodeIndex On Code`
	return OVER_PROPERTIES.has(state.member) ? 'propertyName' : 'variableName';
};

/** Reads a class outside of the bodies of its members. */
// eslint-disable-next-line complexity -- one case for each thing a header may have next
const readClass = (stream: StringStream, state: ObjectScriptState) => {
	if (state.inline > 0) return readInline(stream, state);

	const comment = readComment(stream, state);

	if (comment) return comment;

	// the body of a member, or of the class, opens at the first column
	if (stream.sol() && stream.peek() === '{') {
		stream.next();
		enterBody(state);

		return 'bracket';
	}

	if (stream.sol() && stream.peek() === '}') {
		stream.next();

		return 'bracket';
	}

	const isStart = stream.sol();
	const wasType = state.afterType;

	state.afterType = false;

	if (stream.eatSpace()) return null;

	const next = stream.peek() ?? '';

	if (next === '"') return readString(stream);
	if (stream.match(NUMBER)) return 'number';

	if (stream.match(/^[[\]]/u)) {
		state.options += stream.current() === '[' ? 1 : -1;
		state.value = false;

		return 'bracket';
	}

	if (next === '(' || next === ')') {
		stream.next();

		if (next === '(') {
			// right after a type come its parameters; after `Extends`, a list
			if (wasType || state.typeParens > 0) state.typeParens += 1;
			else if (state.next === 'type') state.typeList = true;

			state.parens += 1;
		} else {
			if (state.typeParens > 0) state.typeParens -= 1;

			state.typeList = false;
			state.next = 'any';
			state.parens = Math.max(0, state.parens - 1);
		}

		state.value = false;

		return 'bracket';
	}

	if (next === '{' || next === '}') {
		stream.next();

		// the code an option is given: `InitialExpression = {$horolog}`
		if (next === '{' && state.options > 0) {
			state.inline = 1;
			state.parens = 0;
			state.command = '';
			state.label = false;
			state.stage = STATEMENT.test(stream.string.slice(stream.pos))
				? 'command'
				: 'argument';
		}

		return 'bracket';
	}

	if (next === ';') {
		stream.next();
		state.zone = 'class';
		state.next = 'any';

		return 'punctuation';
	}

	// what a member is given by default may be code: `= $$$OK`, `= ##class(A).B()`
	if (next === '$') return readDollar(stream, state);
	if (next === '#') return readHash(stream, state);
	if (next === '.') return readPoint(stream, state);
	if (stream.match(GLOBAL)) return 'variableName.special';

	// a type may have a package, and `%Library` ones begin with a percent sign
	if (stream.match(CLASS_NAME)) return readHeaderWord(stream, state, isStart);

	if (next === '=') {
		stream.next();
		state.value = state.options > 0 || state.typeParens > 0;

		return 'operator';
	}

	if (next === ',') {
		stream.next();
		state.value = false;
		// after the comma of `Extends (A, B)` there is another type

		return 'punctuation';
	}

	if (stream.match(/^[&:]/u)) return 'punctuation';

	stream.next();

	return null;
};

/** Reads a body in another language, until the brace at the first column. */
const readOther = (stream: StringStream, state: ObjectScriptState) => {
	if (stream.sol() && stream.peek() === '}') {
		stream.next();
		state.zone = 'class';
		state.inner = null;

		return 'bracket';
	}

	if (!state.inner) {
		if (stream.eatSpace()) return null;

		// what it begins with says what it is
		state.inner = startOf(stream.peek() === '<' ? xml : json);
	}

	const { parser, state: inside } = state.inner;

	return parser.token(stream, inside);
};

/** Reads what is inside `&sql( )`: SQL, until its parenthesis closes. */
const readSql = (stream: StringStream, state: ObjectScriptState) => {
	const next = stream.peek();

	state.inner ??= startOf(standardSQL);

	if (isAt(state.inner, SQL_BASE)) {
		if (next === '(' || next === ')') {
			stream.next();
			state.sql += next === '(' ? 1 : -1;

			if (state.sql === 0) {
				state.inner = null;
				state.stage = 'after';
			}

			return 'bracket';
		}

		// a variable of the code, given to the SQL or taken from it: `:pCount`
		if (
			stream.match(/^:(?:\.\.)?%?[a-z\u0080-\uffff][\w.\u0080-\uffff]*/iu)
		)
			return 'variableName';
	}

	return state.inner.parser.token(stream, state.inner.state);
};

/** Leaves what was written for the browser: the code goes on after its `>`. */
const leaveMarkup = (stream: StringStream, state: ObjectScriptState) => {
	stream.next();
	state.markup = 0;
	state.inner = null;
	state.stage = 'after';

	return 'keyword';
};

/** Reads what is inside `&html< >` or `&js< >`, until the `>` that closes it. */
const readMarkup = (stream: StringStream, state: ObjectScriptState) => {
	const inner = state.inner!;
	const rest = stream.string.slice(stream.pos);

	if (inner.parser === html) {
		// in the text between its tags, the first `>` is the one that closes it
		if (isAt(inner, HTML_TEXT)) {
			const close = rest.indexOf('>');
			const open = rest.search(/[&<]/u);

			if (close === 0) return leaveMarkup(stream, state);
			if (close > 0 && (open === -1 || close < open)) {
				stream.pos += close;

				return null;
			}
		}
	} else if (isAt(inner, SCRIPT_BASE)) {
		if (stream.eatSpace()) return null;

		// a `<` or a `>` alone opens or closes; `<=`, `>>` and `=>` are of the code
		if (/^<(?![<=])/u.test(rest)) state.markup += 1;
		else if (/^>(?![=>])/u.test(rest)) {
			if (state.markup === 1) return leaveMarkup(stream, state);

			state.markup -= 1;
		}
	}

	// a reader that takes nothing would never end: the piece is left as it is
	const start = stream.pos;
	const style = inner.parser.token(stream, inner.state);

	if (stream.pos === start) stream.next();

	return style;
};

/** Reads the line that names a routine in a file of it: `ROUTINE Name [Type=MAC]`. */
const readHead = (stream: StringStream, state: ObjectScriptState) => {
	if (stream.eatSpace()) return null;
	if (stream.sol() && stream.match(/^routine\b/iu)) {
		state.next = 'name';

		return 'keyword';
	}
	if (stream.match(/^[[\]]/u)) {
		state.value = false;

		return 'bracket';
	}
	if (stream.match(CLASS_NAME)) {
		if (state.next === 'name') {
			state.next = 'any';

			return 'className.definition';
		}

		return state.value ? 'atom' : 'attributeName';
	}

	const next = stream.next();

	state.value = next === '=';

	return next === '=' ? 'operator' : 'punctuation';
};

/**
 * What a file is, by its first line with something: only a class begins with one, or
 * with what classes include.
 */
const isClassLine = (line: string) =>
	/^\s*(?:\/\/\/|class\s|include\s|includegenerator\s|import\s|\/\*)/iu.test(
		line,
	);

/** What reads ObjectScript, for the editor and for what formats it. */
export const objectscript: StreamParser<ObjectScriptState> = {
	name: 'objectscript',
	languageData: {
		closeBrackets: { brackets: ['(', '[', '{', '"'] },
		commentTokens: { block: { close: '*/', open: '/*' }, line: '//' },
		indentOnInput: /^\s*\}$/u,
	},
	copyState: (state) => ({
		...state,
		inner: state.inner && {
			parser: state.inner.parser,
			state: state.inner.parser.copyState
				? state.inner.parser.copyState(state.inner.state)
				: { ...(state.inner.state as object) },
		},
	}),
	startState: () => ({
		afterType: false,
		command: '',
		depth: 0,
		dim: false,
		head: false,
		inComment: false,
		inline: 0,
		inner: null,
		isClass: null,
		label: false,
		language: '',
		markup: 0,
		member: '',
		next: 'any',
		options: 0,
		parens: 0,
		sql: 0,
		stage: 'command',
		typeList: false,
		typeParens: 0,
		value: false,
		wantsClass: false,
		wantsMacro: false,
		wantsType: false,
		zone: 'code',
	}),
	indent: (state, textAfter, context) => {
		if (state.zone !== 'code') return null;

		const closes = /^\s*\}/u.test(textAfter) ? 1 : 0;

		// the first level of a method is one step in; at the first column are labels
		return (
			Math.max(state.isClass ? 0 : 1, state.depth + 1 - closes) *
			context.unit
		);
	},
	token: (stream, state) => {
		if (stream.sol()) state.head = false;

		if (state.isClass === null && stream.string.trim()) {
			// a comment above may be of either: what comes after it says
			if (/^\s*(?:\/\/(?!\/)|;|#;)/u.test(stream.string)) {
				stream.skipToEnd();

				return 'comment';
			}

			state.isClass = isClassLine(stream.string);
			if (state.isClass) state.zone = 'class';
			else state.head = /^routine\s+[\w%.]+/iu.test(stream.string);
		}

		if (state.inComment) return readBlock(stream, state);
		if (state.head) return readHead(stream, state);
		if (state.zone === 'other') return readOther(stream, state);

		if (state.zone === 'code') {
			// the brace that ends a method ends what was left open in it too
			if (
				stream.sol() &&
				state.isClass &&
				(state.inner || state.markup > 0) &&
				stream.peek() === '}'
			) {
				state.inner = null;
				state.markup = 0;
				state.sql = 0;
			}

			if (state.markup > 0) return readMarkup(stream, state);

			return state.inner
				? readSql(stream, state)
				: readCode(stream, state);
		}

		return readClass(stream, state);
	},
};
