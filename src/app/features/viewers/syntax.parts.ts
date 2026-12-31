import { type Tag, tagHighlighter, tags } from '@lezer/highlight';

/*
 * The parts of code that have a colour of their own, and what the grammars call each.
 * The editor and the blocks of a Markdown page are coloured from this one list, with
 * the variables of syntax.module.css.
 */

/** A part of code with a colour: `--syntax-keyword`. */
export type SyntaxPart =
	| 'attribute'
	| 'comment'
	| 'constant'
	| 'decorator'
	| 'definition'
	| 'function'
	| 'invalid'
	| 'keyword'
	| 'meta'
	| 'name'
	| 'number'
	| 'operator'
	| 'property'
	| 'punctuation'
	| 'regexp'
	| 'string'
	| 'tag'
	| 'type'
	| 'variable';

/** What the grammars name that is of each part. */
export const SYNTAX_PARTS: ReadonlyArray<
	readonly [part: SyntaxPart, tags: readonly Tag[]]
> = [
	['comment', [tags.comment, tags.docComment]],
	['keyword', [tags.keyword, tags.operatorKeyword, tags.modifier, tags.self]],
	['tag', [tags.tagName]],
	['string', [tags.string, tags.special(tags.string), tags.inserted]],
	['regexp', [tags.regexp]],
	['number', [tags.number]],
	[
		'constant',
		[
			tags.bool,
			tags.null,
			tags.atom,
			tags.escape,
			tags.constant(tags.propertyName),
		],
	],
	['type', [tags.typeName, tags.className, tags.namespace]],
	['attribute', [tags.attributeName]],
	[
		'function',
		[
			tags.function(tags.variableName),
			tags.function(tags.propertyName),
			// the ones of the language are functions before they are its own
			tags.standard(tags.function(tags.variableName)),
			tags.macroName,
			tags.link,
			tags.url,
		],
	],
	[
		// the name a function is given where it is written
		'definition',
		[
			tags.function(tags.definition(tags.variableName)),
			tags.function(tags.definition(tags.propertyName)),
			tags.definition(tags.macroName),
		],
	],
	['meta', [tags.meta, tags.processingInstruction]],
	['decorator', [tags.annotation]],
	// the point of `a.b` joins two names: it is no operator to the eye
	['punctuation', [tags.punctuation, tags.derefOperator]],
	['operator', [tags.operator, tags.function(tags.punctuation)]],
	['name', [tags.variableName]],
	['property', [tags.propertyName]],
	[
		// what is not a plain variable: a global, a `$name`, the ones of the language
		'variable',
		[
			tags.special(tags.variableName),
			tags.labelName,
			tags.standard(tags.variableName),
		],
	],
	['invalid', [tags.invalid, tags.deleted]],
];

/**
 * Names each piece of code by its part (`tok-keyword`), for what is coloured without
 * an editor.
 */
export const partHighlighter = tagHighlighter(
	SYNTAX_PARTS.map(([part, tag]) => ({ class: `tok-${part}`, tag })),
);
